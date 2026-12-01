
'use strict';
/* =====================================================================
   SNAKE, LADDER, n MAYHEM
   Section 1: constants + host-authoritative game engine (no DOM)
   Section 2: DB relay networking via relay.php (host <-> clients)
   Section 3: UI
   ===================================================================== */

//#ENGINE_START
const MAX_PLAYERS = 5;
const BOUNCE_BACK = true;                 // overshooting the finish bounces you back instead of finishing
const TURN_MS = 25000;
const HAND_CAP = 8;                       // assumption: hand size limit so the UI stays readable
const COLORS = ['#ef476f', '#4cc9f0', '#06d6a0', '#ffd166', '#b388ff'];
const FIB_FACES = [1, 1, 2, 3, 5, 8];
const MODES = {
  quick:   { n: 6,  cards: 2, giveAll: true,  giveOn: [] },
  classic: { n: 10, cards: 3, giveAll: false, giveOn: [2, 3, 5] }
};
const CUSTOM_N = [6, 8, 10, 12, 14], CUSTOM_M = [1, 2, 3, 4, 5], CUSTOM_X = [1, 2, 3, 4, 5, 6, 8];
const BOT_NAMES = ['Ada Bot', 'Turing Bot', 'Hopper Bot', 'Lovelace Bot', 'Knuth Bot'];

// timing: 'before' = effect includes the card player's own move, 'after' = starts after their move.
// Temporary effects last "one whole turn" = one full round, i.e. until the card player's next turn.
// Permanent board edits (hercules/jacob = before, hydras/seeYouLadder = after) are applied immediately / after the move.
const CARDS = {
  goalposts:     { name: 'Moving the goalposts',      icon: '🥅', timing: 'before', target: 'none',   desc: 'The finish tile moves like a player.' },
  swap:          { name: 'Putting you in my shoes',   icon: '🔀', timing: 'before', target: 'player', desc: 'Swap places with another player.' },
  playLater:     { name: 'Play later',                icon: '⏭️', timing: 'before', target: 'player', desc: 'Chosen player skips their next turn.' },
  extinction:    { name: 'Extinction',                icon: '☄️', timing: 'before', target: 'none',   desc: 'All snakes vanish for one round, including your move.' },
  noWayUp:       { name: 'No way up',                 icon: '🚫', timing: 'after',  target: 'none',   desc: 'All ladders vanish for one round, after your move.' },
  snakeNoLadder: { name: 'Snake no ladder',           icon: '🐍', timing: 'after',  target: 'none',   desc: 'Ladders turn into snakes for one round, after your move.' },
  justLadder:    { name: 'Just ladder',               icon: '🪜', timing: 'before', target: 'none',   desc: 'Snakes turn into ladders for one round, including your move.' },
  nothingness:   { name: 'Nothingness',               icon: '🕳️', timing: 'before', target: 'none',   desc: 'Every snake and ladder vanishes for one round, including your move.' },
  hercules:      { name: 'Hercules Sword',            icon: '🗡️', timing: 'before', target: 'snake',  desc: 'Permanently remove one snake before you move.' },
  hydras:        { name: 'Hydras',                    icon: '🐉', timing: 'after',  target: 'none',   desc: 'Permanently add a new snake after you move.' },
  seeYouLadder:  { name: 'See you ladder!',           icon: '👋', timing: 'after',  target: 'ladder', desc: 'Permanently remove one ladder after you move.' },
  jacob:         { name: "I'm Jacob",                 icon: '🧗', timing: 'before', target: 'none',   desc: 'Permanently add a new ladder before you move.' },
  fibonacci:     { name: 'Fibonacci',                 icon: '🌀', timing: 'before', target: 'none',   desc: 'The die shows 1, 1, 2, 3, 5, 8 for one round.' },
  wishBack:      { name: 'Wish I could turn back time', icon: '⏪', timing: 'before', target: 'none', desc: 'Die results move players backward for one round.' }
};
const CARD_IDS = Object.keys(CARDS);

const rand = n => Math.floor(Math.random() * n);
const pick = a => a[rand(a.length)];
const clone = o => JSON.parse(JSON.stringify(o));
const rowOf = (t, n) => Math.floor((t - 1) / n);

/* ---------- board generation ---------- */
function genJump(total, n, used, kind, finish) {
  const hi = (finish || total) - 1;
  if (hi < 4) return null;
  for (let k = 0; k < 300; k++) {
    const a = 2 + rand(hi - 1), b = 2 + rand(hi - 1);
    if (a === b || used.has(a) || used.has(b)) continue;
    const lo = Math.min(a, b), up = Math.max(a, b);
    if (rowOf(up, n) - rowOf(lo, n) < 1 || up - lo < Math.ceil(n / 2)) continue;
    used.add(a); used.add(b);
    return kind === 'snake' ? { from: up, to: lo } : { from: lo, to: up };
  }
  return null;
}
function genBoard(n) {
  const total = n * n, count = Math.max(3, Math.floor(n * 0.7));
  const used = new Set([1, total]);
  const snakes = [], ladders = [];
  for (let i = 0; i < count; i++) {
    const s = genJump(total, n, used, 'snake'); if (s) snakes.push(s);
    const l = genJump(total, n, used, 'ladder'); if (l) ladders.push(l);
  }
  return { n, total, snakes, ladders, finish: total };
}
function usedTiles(B) {
  const u = new Set([1, B.total, B.finish]);
  B.snakes.concat(B.ladders).forEach(j => { u.add(j.from); u.add(j.to); });
  return u;
}

/* snakes/ladders that apply to `moverId` right now, after all active card effects */
function effectiveJumps(s, moverId) {
  const fx = s.effects.filter(e => e.mode === 'before' || e.owner !== moverId).map(e => e.type);
  const has = t => fx.includes(t);
  const inv = a => a.map(j => ({ from: j.to, to: j.from }));
  const so = s.board.snakes, lo = s.board.ladders;
  const s2l = has('justLadder'), l2s = has('snakeNoLadder');
  let S = [].concat(s2l ? [] : so, l2s ? inv(lo) : []);
  let L = [].concat(l2s ? [] : lo, s2l ? inv(so) : []);
  if (has('nothingness')) { S = []; L = []; }
  if (has('extinction')) S = [];
  if (has('noWayUp')) L = [];
  return { S, L, fx };
}

function rollOff(ids, rounds) {                    // highest first; ties re-roll among themselves
  const r = ids.map(id => ({ id, value: 1 + rand(6) }));
  rounds.push(r);
  const vals = [...new Set(r.map(x => x.value))].sort((a, b) => b - a);
  const out = [];
  for (const v of vals) {
    const grp = r.filter(x => x.value === v).map(x => x.id);
    out.push(...(grp.length === 1 ? grp : rollOff(grp, rounds)));
  }
  return out;
}

class Game {
  constructor(hooks) {
    this.hooks = hooks;            // { emit(evt) }
    this.seq = 0; this.busy = false; this.timer = null; this.deadline = 0;
    this.speed = 1; this.botFor = -1; this.nextId = 1;
    this.custom = { n: 8, cards: 3, giveOn: [6] };
    this.s = {
      phase: 'lobby', hostId: null, config: Object.assign({ mode: 'quick' }, clone(MODES.quick)),
      players: [], order: [], turnIdx: 0, turnNo: 0, cardUsed: false, armed: null,
      effects: [], pending: [], board: null, lastRoll: null, turnRoll: null,
      finishedOrder: [], ranking: [], busy: false, timerLeft: 0
    };
  }
  sleep(ms) { return new Promise(r => setTimeout(r, ms * this.speed)); }
  emit(type, payload = {}) {
    const s = this.s;
    s.busy = this.busy;
    s.timerLeft = this.deadline ? Math.max(0, this.deadline - Date.now()) : 0;
    this.seq++;
    this.hooks.emit({ seq: this.seq, type, payload, state: s });
  }
  cur() { const s = this.s; return s.players.find(p => p.id === s.order[s.turnIdx]); }
  byId(id) { return this.s.players.find(p => p.id === id); }

  /* ----- lobby ----- */
  setMode(mode) {
    if (mode === 'custom') {
      const c = this.custom;
      this.s.config = { mode: 'custom', n: c.n, cards: c.cards, giveAll: false, giveOn: [...c.giveOn] };
    } else this.s.config = Object.assign({ mode }, clone(MODES[mode]));
  }
  setCustom(o) {
    const c = this.custom;
    if (CUSTOM_N.includes(o.n)) c.n = o.n;
    if (CUSTOM_M.includes(o.cards)) c.cards = o.cards;
    this.setMode('custom');
  }
  toggleX(x) {
    const c = this.custom; if (!CUSTOM_X.includes(x)) return;
    c.giveOn = c.giveOn.includes(x) ? c.giveOn.filter(v => v !== x) : [...c.giveOn, x].sort((a, b) => a - b);
    this.setMode('custom');
  }
  addPlayer(name, isBot) {
    const s = this.s; if (s.players.length >= MAX_PLAYERS) return null;
    const used = new Set(s.players.map(p => p.colorIdx)); let ci = 0; while (used.has(ci)) ci++;
    const p = { id: 'p' + (this.nextId++), name, isBot: !!isBot, colorIdx: ci, pos: 0, finished: false, rank: 0, skip: false, cards: [] };
    s.players.push(p); return p;
  }
  addBot() {
    const names = new Set(this.s.players.map(p => p.name));
    return this.addPlayer(BOT_NAMES.find(n => !names.has(n)) || 'Bot', true);
  }
  removePlayer(id) { this.s.players = this.s.players.filter(p => p.id !== id); }

  startGame() {                                    // returns error string or null
    const s = this.s;
    if (s.phase !== 'lobby') return 'Game already started';
    if (s.players.length < 2) return 'Need at least 2 players (add a bot!)';
    this.runStart().catch(e => console.error(e));
    return null;
  }
  async runStart() {
    const s = this.s, cfg = s.config;
    this.busy = true;
    s.board = genBoard(cfg.n);
    s.effects = []; s.pending = []; s.finishedOrder = []; s.ranking = []; s.armed = null; s.lastRoll = null; s.turnRoll = null;
    s.players.forEach(p => {
      p.pos = 0; p.finished = false; p.rank = 0; p.skip = false; p.cards = [];
      for (let i = 0; i < cfg.cards; i++) p.cards.push(pick(CARD_IDS));
    });
    const rounds = [];
    s.order = rollOff(s.players.map(p => p.id), rounds);
    s.phase = 'rolloff'; s.turnIdx = 0; s.turnNo = 0; this.botFor = -1;
    this.emit('ORDER', { rounds, order: s.order, msg: 'Turn order decided by die roll!' });
    await this.sleep(4200);
    s.phase = 'playing'; s.turnIdx = 0; s.turnNo = 1;
    this.busy = false;
    this.startTurn();
  }
  toLobby() {
    const s = this.s; clearTimeout(this.timer); this.deadline = 0; this.busy = false;
    s.phase = 'lobby'; s.board = null; s.effects = []; s.pending = []; s.order = []; s.finishedOrder = []; s.ranking = [];
    s.players.forEach(p => { p.pos = 0; p.finished = false; p.rank = 0; p.skip = false; p.cards = []; });
    this.emit('LOBBY', { msg: 'Back in the lobby' });
  }

  /* ----- turn flow ----- */
  startTurn() {
    const s = this.s, p = this.cur();
    s.cardUsed = false; s.turnRoll = null; s.armed = null;
    this.deadline = Date.now() + TURN_MS;
    this.emit('TURN', { playerId: p.id, msg: `${p.name}'s turn` });
    clearTimeout(this.timer);
    if (p.isBot) this.scheduleBot();
    else this.timer = setTimeout(() => this.onTimeout(), TURN_MS * this.speed);
  }
  onTimeout() {
    if (this.busy || this.s.phase !== 'playing') return;
    const p = this.cur();
    (p.finished ? this.endTurn() : this.doRoll()).catch(e => console.error(e));
  }
  canAct(pid) { return this.s.phase === 'playing' && !this.busy && this.cur().id === pid; }

  handleIntent(pid, msg) {                         // returns error string or null
    const s = this.s;
    if (!msg || typeof msg.t !== 'string') return 'Bad message';
    switch (msg.t) {
      case 'ROLL':
        if (!this.canAct(pid)) return 'Not your turn';
        if (this.cur().finished) return 'You already finished';
        this.doRoll().catch(e => console.error(e)); return null;
      case 'USE_CARD': return this.useCard(pid, msg);
      case 'END_CARD_PHASE':
        if (!this.canAct(pid)) return 'Not your turn';
        if (this.cur().finished) this.endTurn().catch(e => console.error(e));
        else { s.cardUsed = true; this.emit('CARDS_DONE', {}); }
        return null;
      default: return 'Unknown action';
    }
  }

  validateCard(p, cardId, target, tile) {
    const s = this.s, B = s.board, def = CARDS[cardId];
    if (def.target === 'player') {
      const t = this.byId(target);
      if (!t || t.id === p.id) return 'Choose another player';
      if (t.finished) return 'That player already finished';
      if (cardId === 'playLater' && t.skip) return 'That player is already skipped';
    }
    if (cardId === 'swap' && p.finished) return 'Finished players cannot swap';
    if (cardId === 'goalposts' && p.finished) return 'The goalposts move with your die roll';
    if (cardId === 'hercules') {
      const sn = B.snakes;
      if (!sn.length) return 'There are no snakes to remove';
      if (tile != null && !sn.some(j => j.from === tile)) return 'Pick a snake head';
    }
    if (cardId === 'seeYouLadder') {
      const ls = B.ladders;
      if (!ls.length) return 'There are no ladders to remove';
      if (tile != null && !ls.some(j => j.from === tile)) return 'Pick a ladder foot';
    }
    if (cardId === 'hydras' && !genJump(B.total, B.n, usedTiles(B), 'snake')) return 'No room for another snake';
    if (cardId === 'jacob' && !genJump(B.total, B.n, usedTiles(B), 'ladder')) return 'No room for another ladder';
    return null;
  }
  useCard(pid, m) {
    const s = this.s;
    if (!this.canAct(pid)) return 'Not your turn';
    const p = this.cur();
    if (s.cardUsed) return 'You already used your card phase this turn';
    const idx = p.cards.indexOf(m.cardId);
    if (idx < 0 || !CARDS[m.cardId]) return 'You do not hold that card';
    const err = this.validateCard(p, m.cardId, m.target, m.tile);
    if (err) return err;
    p.cards.splice(idx, 1);
    s.cardUsed = true;
    this.applyCard(p, m.cardId, m.target, m.tile);
    return null;
  }
  applyCard(p, id, target, tile) {
    const s = this.s, B = s.board, def = CARDS[id];
    let msg = `${def.icon} ${p.name} played “${def.name}”`;
    switch (id) {
      case 'goalposts': s.armed = p.id; msg += ' — the finish will shift when they roll!'; break;
      case 'swap': {
        const t = this.byId(target); [p.pos, t.pos] = [t.pos, p.pos];
        msg += ` and swapped places with ${t.name}`; break;
      }
      case 'playLater': { const t = this.byId(target); t.skip = true; msg += ` — ${t.name} skips their next turn`; break; }
      case 'hercules': this.removeJump(B.snakes, tile, B); msg += ' — a snake is gone'; break;
      case 'jacob': { const l = genJump(B.total, B.n, usedTiles(B), 'ladder'); if (l) B.ladders.push(l); msg += ' — a new ladder appears'; break; }
      case 'hydras': case 'seeYouLadder':
        s.pending.push({ type: id, owner: p.id, tile }); msg += ' (takes effect after their move)'; break;
      default: s.effects.push({ type: id, owner: p.id, mode: def.timing });
    }
    this.emit('CARD', { playerId: p.id, cardId: id, msg });
  }
  removeJump(list, tile, B) {
    const cands = list;
    const j = cands.find(x => x.from === tile) || pick(cands);
    if (j) list.splice(list.indexOf(j), 1);
  }
  applyPending(a) {
    const B = this.s.board, p = this.byId(a.owner);
    let msg;
    if (a.type === 'hydras') {
      const sn = genJump(B.total, B.n, usedTiles(B), 'snake');
      if (sn) B.snakes.push(sn);
      msg = `🐉 A new snake rises (${p.name}'s Hydras)`;
    } else {
      this.removeJump(B.ladders, a.tile, B);
      msg = `👋 A ladder is gone (${p.name}'s “See you ladder!”)`;
    }
    this.emit('BOARD', { msg });
  }

  async doRoll() {
    if (this.busy || this.s.phase !== 'playing') return;
    this.busy = true; clearTimeout(this.timer); this.deadline = 0;
    const s = this.s, p = this.cur();
    const fx = effectiveJumps(s, p.id).fx;
    const fib = fx.includes('fibonacci'), back = fx.includes('wishBack');
    const value = pick(fib ? FIB_FACES : [1, 2, 3, 4, 5, 6]);
    s.turnRoll = value; s.lastRoll = { playerId: p.id, value };
    this.emit('ROLL', { playerId: p.id, value, msg: `🎲 ${p.name} rolled ${value}${fib ? ' (Fibonacci die)' : ''}${back ? ' — moving BACK' : ''}` });
    await this.sleep(1200);

    const B = s.board;
    if (s.armed === p.id) {                         // Moving the goalposts: the finish tile moves like a player
      const J0 = effectiveJumps(s, p.id), f0 = B.finish;
      let nf;
      if (back) nf = Math.max(1, f0 - value);       // "Wish I could turn back time": finish goes backward
      else {                                        // normally forward, bouncing off the end of the board
        nf = f0 + value;
        if (nf > B.total) nf = Math.max(1, B.total - (nf - B.total));
      }
      let note = '';
      const fj = J0.L.find(j => j.from === nf) || J0.S.find(j => j.from === nf);   // it follows snakes and ladders too
      if (fj) { note = ` and slides ${nf} → ${fj.to} on a ${J0.L.includes(fj) ? 'ladder' : 'snake'}`; nf = fj.to; }
      B.finish = nf; s.armed = null;
      this.emit('GOALPOSTS', { finish: nf, msg: `🥅 The finish tile moves ${back ? 'back' : 'forward'} (${f0} → ${nf})${note}` });
      await this.sleep(1000);
      await this.settleFinishers();                 // anyone standing on the new finish tile has reached it
    }

    if (!p.finished) {
      const J = effectiveJumps(s, p.id);
      const from = p.pos;
      let to = back ? Math.max(0, from - value) : from + value;
      let bounceTile = null;
      if (!back && from > B.finish) {                  // already past the finish: keep moving, bouncing off the END of the board.
        if (to > B.total) { bounceTile = B.total; to = BOUNCE_BACK ? Math.max(0, B.total - (to - B.total)) : B.total; }   // Forward moves can't win from here; snakes or turning back time bring you down to it.
      } else if (!back && to > B.finish) {             // overshooting the finish bounces you back
        if (BOUNCE_BACK) { bounceTile = B.finish; to = Math.max(0, B.finish - (to - B.finish)); } else to = B.finish;
      }
      p.pos = to;
      this.emit('MOVE', { playerId: p.id, from, to, bounceAt: bounceTile, msg: bounceTile != null ? `↩️ ${p.name} bounced off ${bounceTile === B.total && from > B.finish ? 'the end of the board' : 'the finish'} back to ${to}` : '' });
      await this.sleep(250 + (bounceTile != null ? (bounceTile - from) + (bounceTile - to) : Math.abs(to - from)) * 130);   // leave time for the hops
      if (to > 0 && to === B.finish) await this.finishPlayer(p);
      else if (to > 0) {
        const lad = J.L.find(j => j.from === to), snk = J.S.find(j => j.from === to), jmp = lad || snk;
        if (jmp) {
          const dest = jmp.to;
          p.pos = dest;
          this.emit('JUMP', { playerId: p.id, kind: lad ? 'ladder' : 'snake', from: to, to: dest,
            msg: `${lad ? '🪜' : '🐍'} ${p.name} hit a ${lad ? 'ladder' : 'snake'}: ${to} → ${dest}` });
          await this.sleep(1000);
          if (dest === B.finish) await this.finishPlayer(p);
        }
      }
    }
    await this.endTurn();
  }
  async settleFinishers() {                          // everyone standing exactly on the finish tile finishes
    const s = this.s;
    for (const id of s.order) {
      const q = this.byId(id);
      if (!q.finished && q.pos > 0 && q.pos === s.board.finish) await this.finishPlayer(q);
    }
  }
  async finishPlayer(p) {
    const s = this.s;
    p.finished = true; s.finishedOrder.push(p.id); p.rank = s.finishedOrder.length;
    this.emit('FINISH', { playerId: p.id, rank: p.rank, msg: `🏁 ${p.name} finished in place #${p.rank}!` });
    await this.sleep(900);
  }

  async endTurn() {
    const s = this.s;
    this.busy = true; clearTimeout(this.timer); this.deadline = 0;
    const p = this.cur();
    if (s.finishedOrder.length >= s.players.length - 1) return this.endGame();
    // deadlock breaker: if every remaining player is past the finish, nobody could ever reach it
    const live = s.players.filter(x => !x.finished);
    if (live.every(x => x.pos > s.board.finish)) {
      const nf = Math.min(...live.map(x => x.pos));
      s.board.finish = nf;
      this.emit('GOALPOSTS', { finish: nf, msg: `🥅 Everyone left is past the finish — it springs forward to tile ${nf}` });
      await this.sleep(900);
      await this.settleFinishers();
      if (s.finishedOrder.length >= s.players.length - 1) return this.endGame();
    }

    const mine = s.pending.filter(x => x.owner === p.id);
    s.pending = s.pending.filter(x => x.owner !== p.id);
    for (const a of mine) { this.applyPending(a); await this.sleep(800); }
    s.armed = null;

    const cfg = s.config;
    if ((cfg.giveAll || (s.turnRoll != null && cfg.giveOn.includes(s.turnRoll))) && p.cards.length < HAND_CAP) {
      p.cards.push(pick(CARD_IDS));
      this.emit('CARD_GAINED', { playerId: p.id, msg: `🃏 ${p.name} drew a power-up card` });
      await this.sleep(500);
    }
    await this.advance();
    this.busy = false;
    this.startTurn();
  }
  async advance() {
    const s = this.s; let skipped, guard = 0;
    do {
      s.turnIdx = (s.turnIdx + 1) % s.order.length;
      const pl = this.cur();
      const gone = s.effects.filter(e => e.owner === pl.id);
      if (gone.length) {
        s.effects = s.effects.filter(e => e.owner !== pl.id);
        this.emit('EFFECTS_END', { msg: `⌛ ${pl.name}'s card effect${gone.length > 1 ? 's' : ''} wore off` });
      }
      skipped = false;
      if (pl.skip) {
        pl.skip = false; skipped = true;
        this.emit('SKIP', { playerId: pl.id, msg: `⏭️ ${pl.name}'s turn is skipped` });
        await this.sleep(800);
      }
    } while (skipped && ++guard < 20);
    s.turnNo++;
  }
  endGame() {
    const s = this.s;
    s.players.filter(p => !p.finished).forEach(p => { p.finished = true; s.finishedOrder.push(p.id); p.rank = s.finishedOrder.length; p.lastPlace = true; });
    s.ranking = [...s.finishedOrder]; s.phase = 'ended';
    clearTimeout(this.timer); this.deadline = 0; this.busy = false;
    this.emit('GAME_OVER', { msg: 'Game over!' });
  }

  /* ----- bots ----- */
  scheduleBot() {
    if (this.botFor === this.s.turnNo) return;
    this.botFor = this.s.turnNo;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.botTurn().catch(e => console.error(e)), 900 * this.speed);
  }
  takeover(pid) {                                   // human left mid-game -> bot plays for them
    const p = this.byId(pid); if (!p) return;
    p.isBot = true; if (!/🤖/.test(p.name)) p.name += ' 🤖';
    if (this.s.phase === 'playing' && !this.busy && this.cur().id === pid) { clearTimeout(this.timer); this.scheduleBot(); }
  }
  async botTurn() {
    const s = this.s;
    if (this.busy || s.phase !== 'playing') return;
    const p = this.cur(); if (!p.isBot) return;
    if (!s.cardUsed && p.cards.length && Math.random() < 0.6) {
      const act = this.botPickCard(p);
      if (act) { this.useCard(p.id, act); await this.sleep(1100); }
    }
    if (this.busy || s.phase !== 'playing') return;
    if (p.finished) await this.endTurn(); else await this.doRoll();
  }
  botPickCard(p) {
    const s = this.s, B = s.board;
    const others = s.players.filter(x => x.id !== p.id && !x.finished);
    const leader = [...others].sort((a, b) => b.pos - a.pos)[0];
    const opts = [];
    for (const cid of new Set(p.cards)) {
      const def = CARDS[cid], act = { t: 'USE_CARD', cardId: cid };
      if (def.target === 'player') {
        if (!others.length) continue;
        if (cid === 'swap') { if (!leader || leader.pos <= p.pos + 3) continue; act.target = leader.id; }
        else act.target = (leader || pick(others)).id;
      }
      if (def.target === 'snake') {
        const sn = B.snakes; if (!sn.length) continue;
        const near = sn.filter(j => j.from > p.pos && j.from <= p.pos + 8);
        act.tile = (near.length ? pick(near) : pick(sn)).from;
      }
      if (def.target === 'ladder') {
        const ls = B.ladders; if (!ls.length) continue;
        act.tile = pick(ls).from;
      }
      if (this.validateCard(p, cid, act.target, act.tile)) continue;
      opts.push(act);
    }
    return opts.length ? pick(opts) : null;
  }
}
//#ENGINE_END

/* =====================================================================
   SECTION 2: DB RELAY NETWORKING (relay.php + GameDB, polling; no WebRTC)
   Topology: star. The host's browser runs `Game` (authoritative). Clients only send
   intents; the host validates every one (right turn? card in hand? legal target?).
   Messages travel through the database (relay.php), and everyone polls for new ones.
     client -> host : {t:'HELLO',name} | {t:'PING'} | {t:'BYE'} | {t:'ROLL'} |
                      {t:'USE_CARD',cardId,target?,tile?} | {t:'END_CARD_PHASE'}
     host -> client : {t:'WELCOME',you} | {t:'EVENT',seq,type,payload,state} | {t:'REJECT',reason} | {t:'ERROR',msg}
   Every EVENT carries a full state snapshot (the state is tiny), filtered per player so
   other players' hands stay hidden. Clients drop events with seq <= lastSeq.
   Each client has a secret random id; the host addresses messages to it, so a client
   only ever receives its own (hand-filtered) view.
   ===================================================================== */
const RELAY_URL = 'relay.php';
const POLL_HOST_MS = 600;          // host polls for player intents
const POLL_CLIENT_MS = 1000;       // clients poll for events
const POLL_BURST_MS = 450;         // faster polling for a few seconds after a client acts
const POLL_HIDDEN_MS = 3000;       // clients in a background tab
const PING_MS = 6000;              // client keep-alive
const CLIENT_TIMEOUT_MS = 22000;   // host: no message from a client for this long -> bot takes over
const HOST_DEAD_MS = 25000;        // client: host silent for this long -> leave
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const makeCode = () => Array.from({ length: 5 }, () => ALPHA[rand(ALPHA.length)]).join('');
const randHex = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => b.toString(16).padStart(2, '0')).join('');

const Net = {
  sess: 0, isHost: false, myId: null, code: null, lastSeq: 0, left: false,
  cid: null, token: null, since: 0, pollT: null, polling: false, errCount: 0, burstUntil: 0,
  outQ: Promise.resolve(), clients: new Map(), seen: new Set(),
  pingT: null, watchT: null, joinT: null, welcomed: false, lastAlive: 0, lastPollOk: 0, lastToast: 0
};
let game = null;                 // only exists on the host

function viewFor(st, pid) {      // hide other players' hand contents
  const v = clone(st);
  v.players.forEach(p => { if (p.id !== pid) p.cards = p.cards.map(() => '?'); });
  return v;
}

async function relay(body, keepalive) {
  const res = await fetch(RELAY_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), keepalive: !!keepalive
  });
  let data = null; try { data = await res.json(); } catch (e) {}
  if (!res.ok) { const err = new Error((data && data.error) || ('HTTP ' + res.status)); err.status = res.status; throw err; }
  if (!data) throw new Error('Bad server response');
  return data;
}

function destroyNet() {
  const wasHost = Net.isHost, code = Net.code, token = Net.token, cid = Net.cid, welcomed = Net.welcomed;
  Net.left = true;
  clearTimeout(Net.pollT); clearInterval(Net.pingT); clearInterval(Net.watchT); clearTimeout(Net.joinT);
  if (code) {   // best-effort goodbye (keepalive lets it finish even while the page unloads)
    if (wasHost && token) relay({ action: 'close', room: code, token }, true).catch(() => {});
    else if (cid && welcomed) relay({ action: 'send', room: code, from: cid, body: JSON.stringify({ t: 'BYE' }) }, true).catch(() => {});
  }
  if (game) { clearTimeout(game.timer); game.hooks = { emit() {} }; }
  Net.sess++;
  Object.assign(Net, {
    isHost: false, myId: null, code: null, lastSeq: 0, cid: null, token: null, since: 0, pollT: null, polling: false,
    errCount: 0, burstUntil: 0, outQ: Promise.resolve(), clients: new Map(), seen: new Set(),
    pingT: null, watchT: null, joinT: null, welcomed: false
  });
  game = null;
}
function failNet(text) { if (Net.left) return; menuError(text); backToMenu(); }

/* ---------- outgoing queue (one request in flight, so messages keep their order) ---------- */
function enqueue(job) {
  const sess = Net.sess;
  Net.outQ = Net.outQ
    .then(() => (sess === Net.sess ? job().catch(() => job()) : null))   // one retry
    .catch(() => {
      if (sess !== Net.sess || Date.now() - Net.lastToast < 5000) return;
      Net.lastToast = Date.now(); toast('Connection problem… retrying');
    });
}
function sendFromHost(msgs) {                       // msgs: [{to, body}]
  const room = Net.code, token = Net.token;
  for (let i = 0; i < msgs.length; i += 10) {
    const chunk = msgs.slice(i, i + 10);
    enqueue(() => relay({ action: 'send', room, token, msgs: chunk }));
  }
}
function sendToHost(msg) {
  const room = Net.code, from = Net.cid, body = JSON.stringify(msg), sess = Net.sess;
  enqueue(() => relay({ action: 'send', room, from, body }));
  Net.burstUntil = Date.now() + 2500;               // expect a reply soon: poll faster for a moment
  if (!Net.polling && sess === Net.sess) schedulePoll(sess, POLL_BURST_MS);
}

/* ---------- polling loop ---------- */
function schedulePoll(sess, delay) {
  if (sess !== Net.sess || Net.left) return;
  clearTimeout(Net.pollT);
  Net.pollT = setTimeout(() => poll(sess), delay);
}
function pollDelay() {
  if (Net.errCount) return Math.min(8000, 1000 * 2 ** Math.min(Net.errCount, 3));   // back off on errors
  if (Net.isHost) return POLL_HOST_MS;
  if (document.hidden) return POLL_HIDDEN_MS;
  return Date.now() < Net.burstUntil ? POLL_BURST_MS : POLL_CLIENT_MS;
}
async function poll(sess) {
  if (sess !== Net.sess || Net.left || Net.polling) return;
  Net.polling = true;
  let more = false;
  try {
    // The host re-reads a small window of recent ids: two players' messages inserted at the same instant
    // can become visible out of id order, and the window makes sure none is skipped (Net.seen dedupes).
    const body = { action: 'poll', room: Net.code, as: Net.cid, since: Math.max(0, Net.since - (Net.isHost ? 40 : 0)) };
    if (Net.isHost) body.token = Net.token;
    const r = await relay(body);
    if (sess !== Net.sess) return;
    Net.errCount = 0; Net.lastPollOk = Date.now();
    if (r.alive) Net.lastAlive = Date.now();
    for (const m of r.msgs) {
      if (Net.seen.has(m.id)) continue;
      Net.seen.add(m.id); Net.since = Math.max(Net.since, m.id);
      if (Net.isHost) hostHandle(m); else clientHandle(m);
      if (sess !== Net.sess) return;
    }
    if (Net.seen.size > 400) { const floor = Net.since - 200; Net.seen.forEach(id => { if (id < floor) Net.seen.delete(id); }); }
    more = r.msgs.length >= 50;
    if (!Net.isHost && !r.alive && Date.now() - Net.lastAlive > HOST_DEAD_MS) return failNet('The host left the game.');
  } catch (e) {
    if (sess !== Net.sess) return;
    Net.errCount++;
    if (Net.isHost && (e.status === 403 || e.status === 404)) return failNet('The room was closed by the server.');
    if (Net.errCount > 10) return failNet('Lost connection to the server.');
  } finally {
    if (sess === Net.sess) Net.polling = false;
  }
  schedulePoll(sess, more ? 0 : pollDelay());
}
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && Net.code && !Net.isHost && !Net.polling) schedulePoll(Net.sess, 0);
});

/* ---------- host ---------- */
async function createRoom(name, attempt = 0) {
  destroyNet(); Net.left = false;
  const sess = Net.sess;
  Net.isHost = true; Net.cid = 'host'; Net.token = randHex(16);
  const code = makeCode();
  try { await relay({ action: 'create', room: code, token: Net.token }); }
  catch (e) {
    if (sess !== Net.sess) return;
    if (e.status === 409 && attempt < 5) return createRoom(name, attempt + 1);
    menuError('Network error: ' + e.message); backToMenu(); return;
  }
  if (sess !== Net.sess) return;
  Net.code = code; Net.lastPollOk = Date.now();
  game = new Game({ emit: onHostEmit });
  const me = game.addPlayer(name, false);
  game.s.hostId = me.id; Net.myId = me.id;
  $('lobbyCode').textContent = code;
  game.emit('LOBBY', {});
  Net.since = 0; schedulePoll(sess, 0);
  Net.watchT = setInterval(hostWatch, 3000);
}
function onHostEmit(evt) {
  const out = [];
  Net.clients.forEach((c, cid) => out.push({
    to: cid, body: JSON.stringify({ t: 'EVENT', seq: evt.seq, type: evt.type, payload: evt.payload, state: viewFor(evt.state, c.pid) })
  }));
  if (out.length) sendFromHost(out);
  UI.onEvent({ seq: evt.seq, type: evt.type, payload: evt.payload, state: viewFor(evt.state, Net.myId) });
}
function hostHandle(m) {
  let msg; try { msg = JSON.parse(m.body); } catch (e) { return; }
  if (!msg || typeof msg !== 'object') return;
  const cid = m.from_id;
  if (msg.t === 'HELLO') return onHello(cid, msg);
  const c = Net.clients.get(cid); if (!c) return;
  c.last = Date.now();
  if (msg.t === 'PING') return;
  if (msg.t === 'BYE') return onPlayerGone(cid);
  if (!game) return;
  const err = game.handleIntent(c.pid, msg);
  if (err) sendFromHost([{ to: cid, body: JSON.stringify({ t: 'REJECT', reason: err }) }]);
}
function onHello(cid, msg) {
  const refuse = text => sendFromHost([{ to: cid, body: JSON.stringify({ t: 'ERROR', msg: text }) }]);
  if (Net.clients.has(cid)) return;
  if (!game || game.s.phase !== 'lobby') return refuse('That game has already started.');
  if (game.s.players.length >= MAX_PLAYERS) {
    const bot = [...game.s.players].reverse().find(p => p.isBot);
    if (!bot) return refuse('The room is full (5 players).');
    game.removePlayer(bot.id);                       // a human takes a bot's seat
  }
  const name = String(msg.name || 'Player').trim().slice(0, 16) || 'Player';
  const p = game.addPlayer(name, false);
  Net.clients.set(cid, { pid: p.id, last: Date.now() });
  sendFromHost([{ to: cid, body: JSON.stringify({ t: 'WELCOME', you: p.id }) }]);
  game.emit('LOBBY', { msg: `${name} joined` });
}
function hostWatch() {
  if (Date.now() - Net.lastPollOk > 10000) return;   // our own tab was stalled/throttled: don't blame players
  const now = Date.now();
  [...Net.clients].forEach(([cid, c]) => { if (now - c.last > CLIENT_TIMEOUT_MS) onPlayerGone(cid); });
}
function onPlayerGone(cid) {
  const c = Net.clients.get(cid); if (!c || !game) return;
  Net.clients.delete(cid);
  const p = game.byId(c.pid); if (!p) return;
  if (game.s.phase === 'lobby') { game.removePlayer(c.pid); game.emit('LOBBY', { msg: `${p.name} left` }); }
  else {
    const nm = p.name;
    game.takeover(c.pid);
    game.emit('PLAYER_LEFT', { msg: `${nm} disconnected — a bot takes over` });
  }
}

/* ---------- client ---------- */
async function joinRoom(name, code) {
  destroyNet(); Net.left = false;
  const sess = Net.sess;
  Net.isHost = false; Net.code = code; Net.cid = randHex(8);
  try { await relay({ action: 'join', room: code }); }
  catch (e) {
    if (sess !== Net.sess) return;
    return failNet(e.status === 404 ? 'Room not found. Check the code.' : 'Network error: ' + e.message);
  }
  if (sess !== Net.sess) return;
  Net.lastAlive = Date.now(); Net.since = 0;
  Net.joinT = setTimeout(() => { if (!Net.welcomed) failNet('Could not reach that room. Check the code and try again.'); }, 12000);
  schedulePoll(sess, 0);
  sendToHost({ t: 'HELLO', name });
  Net.pingT = setInterval(() => sendToHost({ t: 'PING' }), PING_MS);
}
function clientHandle(m) {
  let msg; try { msg = JSON.parse(m.body); } catch (e) { return; }
  if (!msg || typeof msg !== 'object') return;
  if (msg.t === 'WELCOME') { Net.welcomed = true; clearTimeout(Net.joinT); Net.myId = msg.you; }
  else if (msg.t === 'EVENT') {
    if (msg.seq <= Net.lastSeq) return;             // stale/duplicate
    Net.lastSeq = msg.seq;
    UI.onEvent({ seq: msg.seq, type: msg.type, payload: msg.payload, state: msg.state });
  }
  else if (msg.t === 'REJECT') toast(msg.reason);
  else if (msg.t === 'ERROR') { clearTimeout(Net.joinT); failNet(msg.msg); }
}

/* ---------- send an intent (host handles it locally, clients send it to the host) ---------- */
function sendIntent(msg) {
  if (Net.isHost) {
    const err = game && game.handleIntent(Net.myId, msg);
    if (err) toast(err);
  } else if (Net.code && Net.welcomed) sendToHost(msg);
}

/* =====================================================================
   SECTION 3: UI
   ===================================================================== */
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let S = null;                                    // latest state snapshot (my view)
const UI = { deadline: 0, rolling: false, target: null, pickCard: null, boardSig: '', tokSig: '', tokens: {}, hopping: {}, onEvent };

function toast(msg) {
  const d = document.createElement('div'); d.textContent = msg; $('toast').appendChild(d);
  setTimeout(() => d.remove(), 3200);
}
function menuError(t) { $('menuErr').textContent = t; }
function show(name) {
  ['menu', 'lobby', 'game'].forEach(n => $('screen-' + n).classList.toggle('hidden', n !== name));
}
function backToMenu() {
  destroyNet(); S = null; UI.boardSig = ''; UI.tokSig = '';
  $('overlay').classList.add('hidden'); show('menu');
}
function me() { return S && S.players.find(p => p.id === Net.myId); }
function pById(id) { return S.players.find(p => p.id === id); }
function curPlayer() { return S && S.phase === 'playing' ? pById(S.order[S.turnIdx]) : null; }

/* ---------- events ---------- */
function onEvent(evt) {
  S = evt.state;
  const t = evt.type, pl = evt.payload || {};
  if (pl.msg) addLog(pl.msg, t);
  UI.deadline = S.timerLeft > 0 ? performance.now() + S.timerLeft : 0;

  if (S.phase === 'lobby') {
    show('lobby'); $('overlay').classList.add('hidden'); $('lobbyCode').textContent = Net.code || '-----';
    renderLobby();
    return;
  }
  show('game');
  if (t === 'ORDER') { $('log').innerHTML = ''; addLog(pl.msg, 'TURN'); UI.target = null; UI.pickCard = null; showOrder(pl); }
  if (t === 'TURN') $('overlay').classList.add('hidden');
  if (t === 'ROLL') rollDie(pl.value);
  if (t === 'MOVE') hopToken(pl);
  if (t === 'CARD' && pl.playerId !== Net.myId) showCardPop(pl);
  if (t === 'GAME_OVER') showResults();
  renderGame();
}
function addLog(msg, cls) {
  const d = document.createElement('div'); d.className = cls || ''; d.textContent = msg;
  const log = $('log'); log.appendChild(d);
  while (log.children.length > 80) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}

/* ---------- lobby ---------- */
function rulesText(c) {
  return `${c.n}×${c.n} board · ${c.cards} starting card${c.cards > 1 ? 's' : ''} · ` +
    (c.giveAll ? 'a new card every turn' : (c.giveOn.length ? `a new card when you roll ${c.giveOn.join(', ')}` : 'no card refills'));
}
function renderLobby() {
  const host = Net.isHost, c = S.config, dis = host ? '' : 'disabled';
  $('pcount').textContent = `(${S.players.length}/${MAX_PLAYERS})`;
  $('lobbyPlayers').innerHTML = S.players.map(p => `
    <div class="prow0"><span class="dot" style="background:${COLORS[p.colorIdx]}"></span>
      <b style="flex:1">${esc(p.name)}${p.id === Net.myId ? ' <span class="mut">(you)</span>' : ''}</b>
      ${p.id === S.hostId ? '<span title="host">👑</span>' : ''}${p.isBot ? '<span title="bot">🤖</span>' : ''}
      ${host && p.isBot ? `<button class="btn alt sm" data-lobby="kick" data-val="${p.id}">✕</button>` : ''}
    </div>`).join('');
  const bots = S.players.filter(p => p.isBot).length;
  const chip = (act, val, on) => `<button class="chip ${on ? 'on' : ''}" ${dis} data-lobby="${act}" data-val="${val}">${val}</button>`;
  $('settings').innerHTML = `
    <h3>Game settings ${host ? '' : '<span class="mut" style="font-size:14px">(host controls these)</span>'}</h3>
    <div class="lbl">Mode</div>
    <div class="seg">
      <button class="chip ${c.mode === 'quick' ? 'on' : ''}" ${dis} data-lobby="mode" data-val="quick">⚡ Quick match</button>
      <button class="chip ${c.mode === 'classic' ? 'on' : ''}" ${dis} data-lobby="mode" data-val="classic">🎲 Classic</button>
      <button class="chip ${c.mode === 'custom' ? 'on' : ''}" ${dis} data-lobby="mode" data-val="custom">🛠️ Custom</button>
    </div>
    ${c.mode === 'custom' ? `
      <div class="lbl">Board size (n×n)</div><div class="seg">${CUSTOM_N.map(v => chip('n', v, c.n === v)).join('')}</div>
      <div class="lbl">Starting cards</div><div class="seg">${CUSTOM_M.map(v => chip('m', v, c.cards === v)).join('')}</div>
      <div class="lbl">Draw a card when you roll…</div><div class="seg">${CUSTOM_X.map(v => chip('x', v, c.giveOn.includes(v))).join('')}</div>` : ''}
    <div class="rules">${rulesText(c)}</div>
    <div class="lbl">Bots (fill empty seats)</div>
    <div class="stepper">
      <button class="btn alt sm" ${dis} data-lobby="botminus" ${bots ? '' : 'disabled'}>−</button><b>${bots}</b>
      <button class="btn alt sm" ${dis} data-lobby="botplus" ${S.players.length >= MAX_PLAYERS ? 'disabled' : ''}>+</button>
    </div>
    ${host ? `<button class="btn big" style="width:100%" data-lobby="start" ${S.players.length < 2 ? 'disabled' : ''}>Start game</button>`
           : '<div class="mut" style="text-align:center">Waiting for the host to start…</div>'}`;
}
function lobbyAction(act, val) {
  if (!Net.isHost || !game || game.s.phase !== 'lobby') return;
  switch (act) {
    case 'mode': game.setMode(val); break;
    case 'n': game.setCustom({ n: +val }); break;
    case 'm': game.setCustom({ cards: +val }); break;
    case 'x': game.toggleX(+val); break;
    case 'botplus': if (!game.addBot()) toast('Room is full'); break;
    case 'botminus': { const b = [...game.s.players].reverse().find(p => p.isBot); if (b) game.removePlayer(b.id); break; }
    case 'kick': { const p = game.byId(val); if (p && p.isBot) game.removePlayer(val); break; }
    case 'start': { const err = game.startGame(); if (err) toast(err); return; }
  }
  game.emit('LOBBY', {});
}

/* ---------- board rendering (single SVG, 100 units per tile) ---------- */
function tileXY(t, n) {
  if (t <= 0) return { x: 50, y: n * 100 + 42 };
  const i = t - 1, row = Math.floor(i / n), c = i % n, col = row % 2 === 0 ? c : n - 1 - c;
  return { x: col * 100 + 50, y: (n - 1 - row) * 100 + 50, row, col };
}
function snakeSVG(j, n, idx) {
  const a = tileXY(j.from, n), b = tileXY(j.to, n);
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, px = -dy / len, py = dx / len;
  const amp = Math.min(70, len * 0.22) * (idx % 2 ? 1 : -1);
  const c1 = { x: a.x + dx * .25 + px * amp, y: a.y + dy * .25 + py * amp };
  const c2 = { x: a.x + dx * .75 - px * amp, y: a.y + dy * .75 - py * amp };
  const bez = t => { const u = 1 - t;
    return { x: u*u*u*a.x + 3*u*u*t*c1.x + 3*u*t*t*c2.x + t*t*t*b.x,
             y: u*u*u*a.y + 3*u*u*t*c1.y + 3*u*t*t*c2.y + t*t*t*b.y }; };
  const hue = [130, 285, 8, 190, 48][idx % 5];
  const main = `hsl(${hue} 65% 48%)`, dark = `hsl(${hue} 55% 24%)`, spot = `hsl(${hue} 60% 34%)`;

  // body: sample the curve, give each point a half-width, offset along the normal
  const N = 44, P = [], W = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    P.push(bez(t));
    W.push(2 + 9 * Math.min(1, t / .15 + .55) * Math.pow(1 - t, .7));   // neck -> thick middle -> thin tail
  }
  const L = [], R = [];
  P.forEach((p, i) => {
    const q = P[Math.min(N, i + 1)], o = P[Math.max(0, i - 1)];
    let tx = q.x - o.x, ty = q.y - o.y; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    L.push([p.x - ty * W[i], p.y + tx * W[i]]); R.push([p.x + ty * W[i], p.y - tx * W[i]]);
  });
  const f = v => v.map(c => c[0].toFixed(1) + ',' + c[1].toFixed(1)).join('L');
  const body = `M${f(L)}L${f(R.slice().reverse())}Z`;
  const spine = 'M' + P.slice(3, N - 1).map(p => p.x.toFixed(1) + ',' + p.y.toFixed(1)).join('L');
  let spots = '';
  for (let i = 4; i < N - 4; i += 3) spots += `<circle cx="${P[i].x.toFixed(1)}" cy="${P[i].y.toFixed(1)}" r="${(W[i] * .42).toFixed(1)}" fill="${spot}" opacity=".6"/>`;

  // head: teardrop pointing away from the body, with eyes and a forked tongue
  const hx = P[0].x - P[2].x, hy = P[0].y - P[2].y, ang = Math.atan2(hy, hx) * 180 / Math.PI;
  const head = `<g transform="translate(${P[0].x.toFixed(1)},${P[0].y.toFixed(1)}) rotate(${ang.toFixed(1)})">
    <path d="M24,0 L34,0 M34,0 L40,-5 M34,0 L40,5" stroke="#e63946" stroke-width="2.5" stroke-linecap="round" fill="none"/>
    <path d="M25,0 C25,-9 12,-17 -6,-13 C-16,-9 -16,9 -6,13 C12,17 25,9 25,0 Z" fill="${main}" stroke="${dark}" stroke-width="3" stroke-linejoin="round"/>
    <circle cx="9" cy="-8" r="4.2" fill="#fff"/><circle cx="9" cy="8" r="4.2" fill="#fff"/>
    <ellipse cx="10" cy="-8" rx="1.3" ry="3" fill="#111"/><ellipse cx="10" cy="8" rx="1.3" ry="3" fill="#111"/>
    <circle cx="21" cy="-3" r="1.1" fill="${dark}"/><circle cx="21" cy="3" r="1.1" fill="${dark}"/></g>`;

  return `<g class="snake">
    <path d="${body}" fill="${dark}" stroke="${dark}" stroke-width="4" stroke-linejoin="round"/>
    <path d="${body}" fill="${main}"/>${spots}
    <path d="${spine}" stroke="rgba(255,255,255,.35)" stroke-width="3" stroke-dasharray="2 12" fill="none" stroke-linecap="round"/>
    ${head}</g>`;
}
function ladderSVG(j, n) {
  const a = tileXY(j.from, n), b = tileXY(j.to, n);
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len, px = -uy * 11, py = ux * 11;
  let o = `<g class="ladder"><line x1="${a.x + px}" y1="${a.y + py}" x2="${b.x + px}" y2="${b.y + py}" stroke="#7a4a1f" stroke-width="7" stroke-linecap="round"/>
    <line x1="${a.x - px}" y1="${a.y - py}" x2="${b.x - px}" y2="${b.y - py}" stroke="#7a4a1f" stroke-width="7" stroke-linecap="round"/>`;
  for (let d = 24; d < len - 8; d += 26) {
    const cx = a.x + ux * d, cy = a.y + uy * d;
    o += `<line x1="${cx + px}" y1="${cy + py}" x2="${cx - px}" y2="${cy - py}" stroke="#e0a868" stroke-width="5" stroke-linecap="round"/>`;
  }
  return o + '</g>';
}
function boardView() {
  const B = S.board;
  if (UI.pickCard) return { S: B.snakes, L: B.ladders };      // while picking, show the real (base) board
  const cp = curPlayer();
  if (cp) { const e = effectiveJumps(S, cp.id); return { S: e.S, L: e.L }; }
  return { S: B.snakes, L: B.ladders };
}
function renderBoard() {
  const B = S.board, n = B.n, v = boardView();
  const sig = JSON.stringify([n, B.finish, v.S, v.L, !!UI.pickCard && UI.pickCard.cardId]);
  const svg = $('board');
  if (sig !== UI.boardSig) {
    UI.boardSig = sig;
    svg.setAttribute('viewBox', `0 0 ${n * 100} ${n * 100 + 84}`);
    let o = '';
    for (let t = 1; t <= B.total; t++) {
      const { x, y, row, col } = tileXY(t, n);
      const fill = t === B.finish ? '#ffd166' : `hsl(${(row * 29 + (col % 2) * 24 + 200) % 360} 62% ${(row + col) % 2 ? 91 : 84}%)`;
      o += `<rect x="${x - 48}" y="${y - 48}" width="96" height="96" rx="12" fill="${fill}"/><text class="tnum" x="${x - 40}" y="${y - 28}">${t}</text>`;
    }
    const fp = tileXY(B.finish, n);
    o += `<text x="${fp.x + 8}" y="${fp.y + 16}" font-size="52" text-anchor="middle">🏁</text>`;
    const st = tileXY(0, n);
    o += `<rect x="6" y="${n * 100 + 8}" width="${n * 100 - 12}" height="68" rx="14" fill="#3a3380"/><text x="${n * 100 / 2}" y="${n * 100 + 66}" text-anchor="middle" font-size="16" fill="#a9a3d6" font-family="Fredoka,sans-serif" font-weight="600">START — everyone waits here</text>`;
    v.L.forEach(j => { o += ladderSVG(j, n); });
    v.S.forEach((j, i) => { o += snakeSVG(j, n, i); });
    $('gStatic').innerHTML = o;
    // pick halos
    let h = '';
    if (UI.pickCard) {
      const list = UI.pickCard.kind === 'snake' ? v.S : v.L;
      list.forEach(j => { const p = tileXY(j.from, n); h += `<circle class="pickhalo" cx="${p.x}" cy="${p.y}" r="34" data-pick="${j.from}"/>`; });
    }
    $('gPick').innerHTML = h;
  }
  renderTokens();
}
function renderTokens() {
  const B = S.board, n = B.n, g = $('gTok');
  const sig = S.players.map(p => p.id + p.colorIdx).join(',') + '|' + n;
  if (sig !== UI.tokSig) {
    UI.tokSig = sig; UI.tokens = {}; UI.hopping = {}; g.innerHTML = '';
    S.players.forEach(p => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      el.setAttribute('class', 'token');
      el.style.transition = 'none';
      el.innerHTML = `<ellipse class="shadow" cy="16" rx="13" ry="4.5" fill="#0005"/><g class="hop"><circle class="body" r="17" fill="${COLORS[p.colorIdx]}" stroke="#fff" stroke-width="3"/><text>${esc([...p.name][0] || '?')}</text></g>`;
      g.appendChild(el); UI.tokens[p.id] = el;
    });
    requestAnimationFrame(() => requestAnimationFrame(() => Object.values(UI.tokens).forEach(el => el.style.transition = '')));
  }
  const byTile = {};
  S.players.forEach(p => { (byTile[p.pos] = byTile[p.pos] || []).push(p); });
  const cp = curPlayer();
  Object.keys(byTile).forEach(pos => {
    const list = byTile[pos], m = list.length, c = tileXY(+pos, n);
    list.forEach((p, k) => {
      const ang = (Math.PI * 2 * k) / m - Math.PI / 2, r = m > 1 ? 20 : 0;
      const el = UI.tokens[p.id]; if (!el || UI.hopping[p.id]) return;   // hopping tokens are driven by hopToken()
      el.style.transform = `translate(${c.x + Math.cos(ang) * r}px,${c.y + Math.sin(ang) * r + (+pos ? 0 : 0)}px)`;
      el.setAttribute('class', 'token' + (cp && cp.id === p.id ? ' cur' : ''));
      el.querySelector('circle').setAttribute('r', m > 1 ? 13 : 17);
      el.style.opacity = p.finished ? .75 : 1;
    });
  });
}

/* ---------- game rendering ---------- */
function renderGame() {
  renderBoard(); renderPlayers(); renderEffects(); renderControls(); renderHand(); renderTargetBar();
}
function renderPlayers() {
  const list = (S.phase === 'playing' || S.phase === 'ended') ? S.order.map(pById) : S.players;
  const curId = S.phase === 'playing' ? S.order[S.turnIdx] : null;
  $('players').innerHTML = list.map(p => `
    <div class="prow ${p.id === curId ? 'turn' : ''} ${p.finished ? 'done' : ''}">
      <span class="dot" style="background:${COLORS[p.colorIdx]}"></span>
      <div class="pname">${esc(p.name)}${p.id === Net.myId ? ' <em class="mut">(you)</em>' : ''}${p.isBot ? ' 🤖' : ''}${p.id === S.hostId ? ' 👑' : ''}</div>
      <div class="pmeta">${p.finished ? (p.lastPlace ? '💀 last place' : '🏁 finished #' + p.rank) : (p.pos ? 'tile ' + p.pos : 'at start') + (p.pos > S.board.finish ? ' · past the finish' : '')}${p.skip ? ' · ⏭️ skips next turn' : ''}</div>
      <div class="pcards">🃏 ${p.cards.length}</div>
    </div>`).join('');
}
function renderEffects() {
  const f = S.effects.map(e => {
    const c = CARDS[e.type], o = pById(e.owner);
    return `<span class="fxchip" style="border-color:${COLORS[o.colorIdx]}">${c.icon} ${c.name} · until ${esc(o.name)}'s next turn</span>`;
  });
  if (S.armed) { const o = pById(S.armed); f.push(`<span class="fxchip" style="border-color:${COLORS[o.colorIdx]}">🥅 Goalposts armed (${esc(o.name)})</span>`); }
  $('fx').innerHTML = f.length ? f.join('') : '<span class="mut" style="font-size:13px">None</span>';
}
function myTurn() { const c = curPlayer(); return !!c && c.id === Net.myId; }
function renderControls() {
  const c = curPlayer(), m = me(), mine = myTurn();
  const btn = $('btnRoll');
  if (S.phase === 'rolloff') $('banner').textContent = 'Rolling for turn order…';
  else if (S.phase === 'ended') $('banner').textContent = 'Game over';
  else if (c) $('banner').textContent = mine ? '👉 Your turn!' : `${c.name}'s turn${c.isBot ? ' (bot)' : ''}`;
  const finished = m && m.finished;
  btn.textContent = finished ? '⏩ End turn' : '🎲 Roll';
  btn.dataset.act = finished ? 'end' : 'roll';
  btn.disabled = !(mine && !S.busy && S.phase === 'playing');
  let hint = '';
  if (mine && !S.busy) hint = finished ? 'You finished — you can still play a card, then end your turn.' : (S.cardUsed ? 'Card played — roll the die!' : 'Play one card (optional), then roll.');
  $('hint').textContent = hint;
  if (!UI.rolling) $('die').textContent = S.lastRoll ? S.lastRoll.value : '🎲';
}
function renderHand() {
  const m = me(), mine = myTurn(), canUse = mine && !S.busy && !S.cardUsed && S.phase === 'playing';
  if (!canUse) { UI.target = null; if (UI.pickCard) { UI.pickCard = null; UI.boardSig = ''; renderBoard(); } }
  if (!m || !m.cards.length) { $('hand').innerHTML = '<div class="empty">No cards in hand.</div>'; return; }
  $('hand').innerHTML = m.cards.map((id, i) => {
    const c = CARDS[id];
    return `<button class="card" data-card="$5025241039" ${canUse ? '' : 'disabled'}>
      <span class="ic">${c.icon}</span><b>${esc(c.name)}</b><small>${esc(c.desc)}</small>
      <span class="tm">${c.timing === 'before' ? 'before your move' : 'after your move'}</span></button>`;
  }).join('');
}
function renderTargetBar() {
  const bar = $('targetBar');
  if (UI.target) {
    const c = CARDS[UI.target.cardId];
    const opts = S.players.filter(p => p.id !== Net.myId && !p.finished && !(UI.target.cardId === 'playLater' && p.skip));
    bar.classList.remove('hidden');
    bar.innerHTML = `<span>${c.icon} <b>${esc(c.name)}</b> — choose a player:</span>` +
      (opts.length ? opts.map(p => `<button class="btn sm" data-target="${p.id}" style="background:${COLORS[p.colorIdx]}; color:#111; box-shadow:none">${esc(p.name)} (${p.pos ? 'tile ' + p.pos : 'start'})</button>`).join('') : '<span class="mut">no valid targets</span>') +
      '<button class="btn alt sm" data-act="cancel">Cancel</button>';
  } else if (UI.pickCard) {
    const c = CARDS[UI.pickCard.cardId], k = UI.pickCard.kind;
    bar.classList.remove('hidden');
    bar.innerHTML = `<span>${c.icon} <b>${esc(c.name)}</b> — click ${k === 'snake' ? "a snake's head" : "a ladder's foot"} on the board</span>
      <button class="btn sm" data-act="random">🎲 Random</button><button class="btn alt sm" data-act="cancel">Cancel</button>`;
  } else bar.classList.add('hidden');
}
function useCardNow(extra) {
  const id = (UI.target || UI.pickCard).cardId;
  UI.target = null; UI.pickCard = null; UI.boardSig = '';
  sendIntent(Object.assign({ t: 'USE_CARD', cardId: id }, extra || {}));
  if (S) { renderBoard(); renderTargetBar(); }
}
function onCardClick(cardId) {
  const def = CARDS[cardId];
  UI.target = null; UI.pickCard = null; UI.boardSig = '';
  if (def.target === 'none') sendIntent({ t: 'USE_CARD', cardId });
  else if (def.target === 'player') UI.target = { cardId };
  else UI.pickCard = { cardId, kind: def.target };
  renderBoard(); renderTargetBar();
}

/* ---------- hopping movement ---------- */
const sleepMs = ms => new Promise(r => setTimeout(r, ms));
async function hopToken(pl) {
  const id = pl.playerId, el = UI.tokens[id];
  if (!el || !S || !S.board || (pl.from === pl.to && pl.bounceAt == null)) return;
  const n = S.board.n, path = [];
  const walk = (a, b) => { const d = b > a ? 1 : -1; for (let t = a + d; t !== b + d; t += d) path.push(t); };
  if (pl.bounceAt != null) { walk(pl.from, pl.bounceAt); walk(pl.bounceAt, pl.to); }   // up to the finish, then back
  else walk(pl.from, pl.to);                                                          // forward, or backward under "turn back time"
  if (!path.length) return;
  UI.hopping[id] = true;
  const ms = Math.max(70, Math.min(130, 700 / path.length));
  const hop = el.querySelector('.hop'), shadow = el.querySelector('.shadow');
  for (const t of path) {
    if (UI.tokens[id] !== el) return;                       // board was rebuilt (new game / left room)
    const c = tileXY(t, n);
    el.style.transition = `transform ${ms}ms linear`;
    el.style.transform = `translate(${c.x}px,${c.y}px)`;
    hop.animate([{ transform: 'translateY(0)', easing: 'ease-out' }, { transform: 'translateY(-26px)', easing: 'ease-in' }, { transform: 'translateY(0)' }], { duration: ms });
    shadow.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.55)', opacity: .45 }, { transform: 'scale(1)', opacity: 1 }], { duration: ms });
    await sleepMs(ms);
  }
  if (UI.tokens[id] !== el) return;
  el.style.transition = '';
  delete UI.hopping[id];
  if (S && S.board) renderTokens();                         // settle on the real position (and fan out shared tiles)
}

/* ---------- die / overlays ---------- */
function rollDie(v) {
  const d = $('die'); UI.rolling = true; d.classList.add('rolling'); let i = 0;
  const iv = setInterval(() => {
    d.textContent = 1 + rand(8);
    if (++i > 12) { clearInterval(iv); d.textContent = v; d.classList.remove('rolling'); UI.rolling = false; }
  }, 85);
}
function showOrder(pl) {
  const names = id => esc(pById(id).name);
  const rounds = pl.rounds.map((r, i) => `<div class="round">${i ? 'Tie-break' : 'Roll'}: ${r.map(x => `${names(x.id)} <b>${x.value}</b>`).join(' · ')}</div>`).join('');
  $('modal').innerHTML = `<h2>🎲 Turn order</h2>${rounds}
    <div class="rank">${pl.order.map((id, i) => `<div><span class="dot" style="background:${COLORS[pById(id).colorIdx]}"></span>${i + 1}. ${names(id)}</div>`).join('')}</div>
    <div class="mut">Highest roll plays first…</div>`;
  $('overlay').classList.remove('hidden');
}
function showResults() {
  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
  $('modal').innerHTML = `<h2>🏆 Final results</h2>
    <div class="rank">${S.ranking.map((id, i) => { const p = pById(id); return `<div><span>${p.lastPlace ? '💀' : medals[i]}</span><span class="dot" style="background:${COLORS[p.colorIdx]}"></span><span style="flex:1">${esc(p.name)}${p.id === Net.myId ? ' (you)' : ''}</span></div>`; }).join('')}</div>
    ${Net.isHost ? '<button class="btn" data-act="again">Play again</button>' : '<div class="mut">Waiting for the host…</div>'}
    <button class="btn alt" data-leave style="margin-left:6px">Leave</button>`;
  $('overlay').classList.remove('hidden');
}

/* ---------- timer bar ---------- */
setInterval(() => {
  if (!S || S.phase !== 'playing') return;
  const bar = $('bar'), left = UI.deadline ? Math.max(0, UI.deadline - performance.now()) : 0;
  bar.firstElementChild.style.width = (UI.deadline ? left / TURN_MS * 100 : 0) + '%';
  bar.classList.toggle('warn', left < 8000);
  if (UI.deadline && myTurn() && !S.busy) $('hint').textContent = `${Math.ceil(left / 1000)}s left — ` + (S.cardUsed ? 'roll the die!' : 'play a card or roll.');
}, 200);

/* ---------- DOM wiring ---------- */
document.addEventListener('click', e => {
  const t = e.target;
  const lob = t.closest('[data-lobby]'); if (lob && !lob.disabled) return lobbyAction(lob.dataset.lobby, lob.dataset.val);
  if (t.closest('[data-leave]')) return backToMenu();
  const card = t.closest('[data-card]'); if (card && !card.disabled) return onCardClick(card.dataset.card);
  const tg = t.closest('[data-target]'); if (tg && UI.target) return useCardNow({ target: tg.dataset.target });
  const pk = t.closest('[data-pick]'); if (pk && UI.pickCard) return useCardNow({ tile: +pk.dataset.pick });
  const act = t.closest('[data-act]');
  if (act) {
    switch (act.dataset.act) {
      case 'roll': return sendIntent({ t: 'ROLL' });
      case 'end': return sendIntent({ t: 'END_CARD_PHASE' });
      case 'cancel': UI.target = null; UI.pickCard = null; UI.boardSig = ''; if (S) { renderBoard(); renderTargetBar(); } return;
      case 'random': if (UI.pickCard) useCardNow({}); return;
      case 'again': if (Net.isHost && game) game.toLobby(); return;
    }
  }
});
$('btnCreate').onclick = () => {
  const name = getName(); menuError(''); createRoom(name);
};
$('btnJoin').onclick = () => {
  const code = $('joinCode').value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 5) return menuError('Enter the 5-character room code.');
  menuError('Connecting…'); joinRoom(getName(), code);
};
$('joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnJoin').click(); });
$('btnCopy').onclick = () => {
  const text = Net.code || '';
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast('Room code copied'), () => toast('Code: ' + text));
};
function getName() {
  const v = $('name').value.trim().slice(0, 16) || 'Player';
  try { localStorage.setItem('snm-name', v); } catch (e) {}
  return v;
}
try { $('name').value = localStorage.getItem('snm-name') || ''; } catch (e) {}
/* ---------- card gallery ---------- */
const TARGET_LABEL = { none: 'No target', player: 'Pick a player', snake: 'Pick a snake', ladder: 'Pick a ladder' };
function buildGallery() {
  $('galTrack').innerHTML = CARD_IDS.map(id => {
    const c = CARDS[id];
    const kind = ['hercules', 'hydras', 'seeYouLadder', 'jacob'].includes(id) ? ['perm', 'Permanent board change']
      : ['swap', 'playLater', 'goalposts'].includes(id) ? ['perm', 'Instant']
      : ['temp', 'One round'];
    return `<div class="gal-card">
      <div class="ic">${c.icon}</div>
      <h3>${esc(c.name)}</h3>
      <p>${esc(c.desc)}</p>
      <div class="gal-tags">
        <span>${c.timing === 'before' ? 'Before your move' : 'After your move'}</span>
        <span class="${kind[0]}">${kind[1]}</span>
        <span>${TARGET_LABEL[c.target]}</span>
      </div>
    </div>`;
  }).join('');
  $('galCount').textContent = CARD_IDS.length + ' cards';
}
function openGallery() { buildGallery(); $('galOverlay').classList.remove('hidden'); $('galTrack').scrollTop = 0; $('galTrack').focus(); }
function closeGallery() { $('galOverlay').classList.add('hidden'); }
document.addEventListener('click', e => {
  if (e.target.closest('[data-gallery]')) openGallery();
  else if (e.target === $('galOverlay')) closeGallery();
});
$('galClose').onclick = closeGallery;
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('galOverlay').classList.contains('hidden')) closeGallery();
});

/* ---------- popup when another player uses a card ---------- */
const CARD_POP_MS = 700;            // keep between 400 and 800
let cardPopTimer = null;
function showCardPop(pl) {
  const who = pById(pl.playerId), c = CARDS[pl.cardId];
  if (!who || !c) return;
  const el = $('cardPop');
  el.style.setProperty('--pc', COLORS[who.colorIdx]);
  el.style.setProperty('--ms', CARD_POP_MS + 'ms');
  el.innerHTML = `<span class="ic">${c.icon}</span>
    <div><b>${esc(who.name)} played<br>${esc(c.name)}</b></div>`;
  el.classList.remove('hidden', 'show');
  void el.offsetWidth;              // restart the animation if two cards come back to back
  el.classList.add('show');
  clearTimeout(cardPopTimer);
  cardPopTimer = setTimeout(() => el.classList.add('hidden'), CARD_POP_MS);
}

/* mouse wheel scrolls the hand sideways */
$('hand').addEventListener('wheel', e => {
  const h = $('hand');
  if (e.deltaY === 0 || h.scrollWidth <= h.clientWidth) return;
  e.preventDefault();
  h.scrollLeft += e.deltaY;
}, { passive: false });

window.addEventListener('beforeunload', () => { try { destroyNet(); } catch (e) {} });
