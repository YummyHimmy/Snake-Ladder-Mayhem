
'use strict';
/* =====================================================================
   SNAKE, LADDER, n MAYHEM
   Section 1: constants + host-authoritative game engine (no DOM)
   Section 2: DB relay networking via relay.php (host <-> clients)
   Section 3: UI
   ===================================================================== */

//#ENGINE_START
const {
  MAX_PLAYERS, BOUNCE_BACK, TURN_MS, REACTION_MS, HAND_CAP, COLORS, FIB_FACES,
  MODES, CUSTOM_N, CUSTOM_M, CUSTOM_X, BOT_NAMES, drawWeightedCard,
  clone, genJump, genBoard, usedTiles, rollOff,
  isStalemateActive, isPinned, isZugzwang, getLeadingActiveOpponents,
  getEffectiveBoard, getValidTargetsForCard, validateCard: rulesValidateCard,
  consumePlayedCard, applyCard: rulesApplyCard, stepTurnStart, stepPassivePawn,
  stepDiceAndMove, stepAfterMove, stepAdvanceTurn
} = Rules;

const rand = n => Math.floor(Math.random() * n);
const pick = a => a[rand(a.length)];
const effectiveJumps = (s, moverId) => getEffectiveBoard(s, moverId);

class Game {
  constructor(hooks) {
    this.hooks = hooks;            // { emit(evt) }
    this.seq = 0; this.busy = false; this.timer = null; this.reactTimer = null; this.botReactTimer = null;
    this.deadline = 0; this.pausedTurnLeft = 0;
    this.speed = 1; this.botFor = -1; this.nextId = 1;
    this.custom = { n: 8, cards: 3, giveOn: [6] };
    this.s = {
      phase: 'lobby', hostId: null, config: Object.assign({ mode: 'quick' }, clone(MODES.quick)),
      players: [], order: [], turnIdx: 0, turnNo: 0, cardUsed: false, armed: null,
      effects: [], pending: [], tileMarkers: { outposts: [], openFile: null, breakthrough: null },
      reaction: null, board: null, lastRoll: null, turnRoll: null,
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
  availablePieces(excludePid = null) {
    const taken = new Set(this.s.players.filter(p => p.id !== excludePid && p.piece).map(p => p.piece));
    return PIECE_IDS.filter(id => !taken.has(id));
  }
  addPlayer(name, isBot) {
    const s = this.s; if (s.players.length >= MAX_PLAYERS) return null;
    const used = new Set(s.players.map(p => p.colorIdx)); let ci = 0; while (used.has(ci)) ci++;
    const avail = this.availablePieces();
    const piece = isBot ? (avail.length ? pick(avail) : null) : null;
    const p = { id: 'p' + (this.nextId++), name, isBot: !!isBot, colorIdx: ci, piece, pos: 0, finished: false, rank: 0, skip: false, prevDie: null, cards: [] };
    s.players.push(p); return p;
  }
  addBot() {
    const names = new Set(this.s.players.map(p => p.name));
    return this.addPlayer(BOT_NAMES.find(n => !names.has(n)) || 'Bot', true);
  }
  removePlayer(id) { this.s.players = this.s.players.filter(p => p.id !== id); }
  pickPiece(pid, pieceId) {
    if (this.s.phase !== 'lobby') return 'Hero tidak bisa diganti setelah game dimulai';
    if (!PIECES[pieceId]) return 'Hero tidak dikenali';
    const p = this.byId(pid);
    if (!p) return 'Pemain tidak ditemukan';
    if (this.s.players.some(other => other.id !== pid && other.piece === pieceId)) return 'Hero sudah dipakai';
    p.piece = pieceId;
    return null;
  }
  assignRemainingPieces() {
    const seen = new Set();
    // Validate uniqueness first; duplicate or invalid pieces get cleared
    this.s.players.forEach(p => {
      if (p.piece && PIECES[p.piece] && !seen.has(p.piece)) seen.add(p.piece);
      else p.piece = null;
    });
    const avail = PIECE_IDS.filter(id => !seen.has(id));
    this.s.players.forEach(p => {
      if (!p.piece && avail.length) {
        const idx = rand(avail.length);
        p.piece = avail.splice(idx, 1)[0];
      }
    });
  }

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
    this.assignRemainingPieces();
    s.board = genBoard(cfg.n);
    s.effects = []; s.pending = []; s.tileMarkers = { outposts: [], openFile: null, breakthrough: null };
    s.reaction = null; s.finishedOrder = []; s.ranking = []; s.armed = null; s.lastRoll = null; s.turnRoll = null;
    s.players.forEach(p => {
      p.pos = 0; p.finished = false; p.rank = 0; p.skip = false; p.prevDie = null; p.cards = [];
      for (let i = 0; i < cfg.cards; i++) p.cards.push(drawWeightedCard());
    });
    const rounds = [];
    s.order = rollOff(s.players.map(p => p.id), rounds);
    s.phase = 'rolloff'; s.turnIdx = 0; s.turnNo = 0; this.botFor = -1;
    this.emit('ORDER', { rounds, order: s.order, msg: 'Urutan permainan ditentukan hasil dadu!' });
    await this.sleep(4200);
    s.phase = 'playing'; s.turnIdx = 0; s.turnNo = 1;
    this.busy = false;
    this.startTurn();
  }
  toLobby() {
    const s = this.s; clearTimeout(this.timer); clearTimeout(this.reactTimer); clearTimeout(this.botReactTimer);
    this.deadline = 0; this.busy = false;
    s.phase = 'lobby'; s.board = null; s.effects = []; s.pending = [];
    s.tileMarkers = { outposts: [], openFile: null, breakthrough: null }; s.reaction = null;
    s.order = []; s.finishedOrder = []; s.ranking = [];
    s.players.forEach(p => { p.pos = 0; p.finished = false; p.rank = 0; p.skip = false; p.prevDie = null; p.cards = []; });
    this.emit('LOBBY', { msg: 'Back in the lobby' });
  }

  /* ----- turn flow ----- */
  startTurn() {
    const s = this.s, p = this.cur();
    const s0 = stepTurnStart(s);
    s0.events.forEach(ev => {
      if (ev.type === 'effects_end') this.emit('EFFECTS_END', { msg: ev.msg });
    });
    this.deadline = Date.now() + TURN_MS;
    this.emit('TURN', { playerId: p.id, msg: `Giliran ${p.name}` });

    const s1 = stepPassivePawn(s);
    s1.events.forEach(ev => {
      if (ev.type === 'passive') this.emit('PASSIVE', { playerId: ev.player, piece: ev.piece, msg: ev.msg });
      if (ev.type === 'move') this.emit('MOVE', { playerId: ev.player, from: ev.from, to: ev.to, nonDice: true });
    });

    clearTimeout(this.timer);
    if (p.isBot) this.scheduleBot();
    else this.timer = setTimeout(() => this.onTimeout(), TURN_MS * this.speed);
  }
  onTimeout() {
    if (this.busy || this.s.phase !== 'playing' || this.s.reaction) return;
    const p = this.cur();
    if (!this.s.cardUsed && isZugzwang(this.s, p.id)) {
      const act = this.botPickCard(p, true);
      if (act) this.useCard(p.id, act);
      if (this.s.reaction) return; // wait for reaction window sebelum rolling
    }
    (p.finished ? this.endTurn() : this.doRoll()).catch(e => console.error(e));
  }
  canAct(pid) { return this.s.phase === 'playing' && !this.busy && !this.s.reaction && this.cur().id === pid; }

  mustPlayZugzwang(pid) {
    if (this.s.cardUsed || !isZugzwang(this.s, pid)) return false;
    const p = this.byId(pid);
    return !!(p && p.cards.some(cid => getValidTargetsForCard(this.s, p, cid).valid));
  }

  handleIntent(pid, msg) {                         // returns error string or null
    const s = this.s;
    if (!msg || typeof msg.t !== 'string') return 'Bad message';
    switch (msg.t) {
      case 'PICK_PIECE': {
        const err = this.pickPiece(pid, msg.piece);
        if (err) return err;
        this.emit('LOBBY', {});
        return null;
      }
      case 'ZWISCHENZUG': return this.onZwischenzug(pid);
      case 'ROLL':
        if (!this.canAct(pid)) return 'Not your turn';
        if (this.cur().finished) return 'You already finished';
        if (this.mustPlayZugzwang(pid)) return 'Zugzwang: you must play a valid card first!';
        this.doRoll().catch(e => console.error(e)); return null;
      case 'USE_CARD': return this.useCard(pid, msg);
      case 'END_CARD_PHASE':
        if (!this.canAct(pid)) return 'Not your turn';
        if (this.mustPlayZugzwang(pid)) return 'Zugzwang: you must play a valid card first!';
        if (this.cur().finished) this.endTurn().catch(e => console.error(e));
        else { s.cardUsed = true; this.emit('CARDS_DONE', {}); }
        return null;
      default: return 'Unknown action';
    }
  }

  validateCard(p, cardId, target, tile, targets, discardCard) {
    return rulesValidateCard(this.s, p, cardId, target, tile, targets, discardCard);
  }
  useCard(pid, m) {
    const s = this.s;
    if (!this.canAct(pid)) return 'Not your turn';
    const p = this.cur();
    if (s.cardUsed) return 'You already used your card phase this turn';
    const idx = p.cards.indexOf(m.cardId);
    if (idx < 0 || !CARDS[m.cardId]) return 'You do not hold that card';
    const err = this.validateCard(p, m.cardId, m.target, m.tile, m.targets, m.discardCard);
    if (err) return err;

    const otherHolders = !isStalemateActive(s)
      ? s.players.filter(o => o.id !== pid && o.cards.includes('zwischenzug'))
      : [];

    if (otherHolders.length) {
      // Open 5s Zwischenzug reaction window; pause 25s turn timer
      this.pausedTurnLeft = this.deadline ? Math.max(1000, this.deadline - Date.now()) : TURN_MS;
      clearTimeout(this.timer);
      this.deadline = 0;

      const mult = consumePlayedCard(s, pid, m.cardId, m.discardCard || null);
      s.reaction = {
        playerId: pid,
        cardId: m.cardId,
        target: m.target || null,
        targets: m.targets || null,
        tile: m.tile ?? null,
        discardCard: m.discardCard || null,
        mult,
        deadline: Date.now() + REACTION_MS
      };
      this.emit('REACTION_OPEN', {
        playerId: pid,
        cardId: m.cardId,
        msg: `⏳ ${p.name} played “${CARDS[m.cardId].name}” — Resolving…`
      });

      clearTimeout(this.reactTimer);
      this.reactTimer = setTimeout(() => this.resolveReaction(null), REACTION_MS * this.speed);

      // Bots holding Zwischenzug: 40% chance to counter if targeted or harmed
      const botReactors = otherHolders.filter(o => o.isBot && this.botShouldCounter(o, s.reaction));
      if (botReactors.length) {
        const chosenBot = pick(botReactors);
        clearTimeout(this.botReactTimer);
        this.botReactTimer = setTimeout(() => {
          if (this.s.reaction) this.onZwischenzug(chosenBot.id);
        }, (900 + rand(1500)) * this.speed);
      }
      return null;
    }

    this.applyResolvedCard(pid, m.cardId, m.target, m.tile, { targets: m.targets, discardCard: m.discardCard });
    return null;
  }

  botShouldCounter(bot, rx) {
    if (Math.random() >= 0.4) return false;
    if (rx.target === bot.id) return true;
    if (Array.isArray(rx.targets) && rx.targets.includes(bot.id)) return true;
    const harmfulAll = ['gambit', 'checkmate', 'perpetualCheck', 'pawnStorm', 'endgame', 'zugzwang', 'stalemate', 'wishBack', 'snakeNoLadder'];
    if (harmfulAll.includes(rx.cardId)) return true;
    return false;
  }

  onZwischenzug(pid) {
    const s = this.s;
    if (s.phase !== 'playing' || !s.reaction) return 'No card is resolving right now';
    if (pid === s.reaction.playerId) return 'Cannot counter your own card';
    const reactor = this.byId(pid);
    if (!reactor || !reactor.cards.includes('zwischenzug')) return 'You do not hold Zwischenzug';
    this.resolveReaction(pid);
    return null;
  }

  resolveReaction(reactorPid) {
    const s = this.s, rx = s.reaction;
    if (!rx) return;
    clearTimeout(this.reactTimer);
    clearTimeout(this.botReactTimer);
    s.reaction = null;

    if (reactorPid) {
      const reactor = this.byId(reactorPid);
      if (reactor) {
        const zi = reactor.cards.indexOf('zwischenzug');
        if (zi >= 0) reactor.cards.splice(zi, 1);
        const owner = this.byId(rx.playerId);
        this.emit('ZWISCHENZUG', {
          playerId: reactorPid,
          cancelledPlayer: rx.playerId,
          cardId: rx.cardId,
          msg: `✋ ${reactor.name} countered ${owner ? owner.name : 'player'}'s “${CARDS[rx.cardId].name}” with Zwischenzug!`
        });
      }
    } else {
      this.applyResolvedCard(rx.playerId, rx.cardId, rx.target, rx.tile, {
        alreadyConsumed: true,
        mult: rx.mult,
        targets: rx.targets,
        discardCard: rx.discardCard
      });
    }

    // Resume turn timer
    const cur = this.cur();
    this.deadline = Date.now() + (this.pausedTurnLeft || TURN_MS);
    if (cur && cur.isBot) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        if (!this.busy && this.s.phase === 'playing') {
          (cur.finished ? this.endTurn() : this.doRoll()).catch(e => console.error(e));
        }
      }, 900 * this.speed);
    } else {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.onTimeout(), (this.pausedTurnLeft || TURN_MS) * this.speed);
      this.emit('CARDS_DONE', {});
    }
  }

  applyResolvedCard(pid, cardId, target, tile, extra = {}) {
    const res = rulesApplyCard(this.s, pid, cardId, target, tile, undefined, extra);
    res.events.forEach(ev => {
      if (ev.type === 'card') this.emit('CARD', { playerId: ev.player, cardId: ev.cardId, msg: ev.msg });
      if (ev.type === 'move') this.emit('MOVE', { playerId: ev.player, from: ev.from, to: ev.to, nonDice: true });
      if (ev.type === 'card_gained') this.emit('CARD_GAINED', { playerId: ev.player, msg: ev.msg });
      if (ev.type === 'card_burned') this.emit('CARD_BURNED', { playerId: ev.player, msg: ev.msg });
      if (ev.type === 'info') this.emit('INFO', { msg: ev.msg });
    });
  }

  async doRoll() {
    if (this.busy || this.s.phase !== 'playing') return;
    this.busy = true; clearTimeout(this.timer); this.deadline = 0;
    const res = stepDiceAndMove(this.s);
    for (const ev of res.events) {
      if (ev.type === 'roll') {
        this.emit('ROLL', { playerId: ev.player, value: ev.value, msg: ev.msg });
        await this.sleep(1200);
      } else if (ev.type === 'passive') {
        this.emit('PASSIVE', { playerId: ev.player, piece: ev.piece, from: ev.from, to: ev.to, msg: ev.msg });
      } else if (ev.type === 'goalposts') {
        this.emit('GOALPOSTS', { finish: ev.finish, msg: ev.msg });
        await this.sleep(1000);
      } else if (ev.type === 'move') {
        this.emit('MOVE', { playerId: ev.player, from: ev.from, to: ev.to, bounceAt: ev.bounceAt, msg: ev.msg });
        const dist = ev.bounceAt != null ? (ev.bounceAt - ev.from) + (ev.bounceAt - ev.to) : Math.abs(ev.to - ev.from);
        await this.sleep(250 + dist * 130);
      } else if (ev.type === 'jump') {
        this.emit('JUMP', { playerId: ev.player, kind: ev.kind, from: ev.from, to: ev.to, msg: ev.msg });
        await this.sleep(1000);
      } else if (ev.type === 'finish') {
        this.emit('FINISH', { playerId: ev.player, rank: ev.rank, msg: ev.msg });
        await this.sleep(900);
      } else if (ev.type === 'info') {
        this.emit('INFO', { msg: ev.msg });
      } else if (ev.type === 'marker') {
        this.emit('MARKER', { msg: ev.msg });
        await this.sleep(600);
      } else if (ev.type === 'card_gained') {
        this.emit('CARD_GAINED', { playerId: ev.player, msg: ev.msg });
        await this.sleep(500);
      } else if (ev.type === 'card_burned') {
        this.emit('CARD_BURNED', { playerId: ev.player, msg: ev.msg });
        await this.sleep(400);
      }
    }
    await this.endTurn();
  }

  async endTurn() {
    const s = this.s;
    this.busy = true; clearTimeout(this.timer); this.deadline = 0;
    const sa = stepAfterMove(s);
    for (const ev of sa.events) {
      if (ev.type === 'goalposts') {
        this.emit('GOALPOSTS', { finish: ev.finish, msg: ev.msg });
        await this.sleep(900);
      } else if (ev.type === 'finish') {
        this.emit('FINISH', { playerId: ev.player, rank: ev.rank, msg: ev.msg });
        await this.sleep(900);
      } else if (ev.type === 'card_gained') {
        this.emit('CARD_GAINED', { playerId: ev.player, msg: ev.msg });
        await this.sleep(500);
      } else if (ev.type === 'card_burned') {
        this.emit('CARD_BURNED', { playerId: ev.player, msg: ev.msg });
        await this.sleep(400);
      } else if (ev.type === 'move') {
        this.emit('MOVE', { playerId: ev.player, from: ev.from, to: ev.to, nonDice: true });
        await this.sleep(250 + Math.abs(ev.to - ev.from) * 130);
      } else if (ev.type === 'info') {
        this.emit('INFO', { msg: ev.msg });
        await this.sleep(500);
      } else if (ev.type === 'board') {
        this.emit('BOARD', { msg: ev.msg });
        await this.sleep(800);
      } else if (ev.type === 'game_over') {
        this.busy = false;
        this.emit('GAME_OVER', { msg: ev.msg });
        return;
      }
    }

    const sv = stepAdvanceTurn(s);
    for (const ev of sv.events) {
      if (ev.type === 'skip') {
        this.emit('SKIP', { playerId: ev.player, msg: ev.msg });
        await this.sleep(800);
      }
    }
    this.busy = false;
    this.startTurn();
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
    if (this.busy || s.phase !== 'playing' || s.reaction) return;
    const p = this.cur(); if (!p.isBot) return;
    const mustPlay = !s.cardUsed && isZugzwang(s, p.id);
    if (!s.cardUsed && p.cards.length && (mustPlay || Math.random() < 0.6)) {
      const act = this.botPickCard(p, mustPlay);
      if (act) {
        this.useCard(p.id, act);
        if (this.s.reaction) return; // resolveReaction will continue the bot's turn
        await this.sleep(1100);
      }
    }
    if (this.busy || s.phase !== 'playing' || this.s.reaction) return;
    if (p.finished) await this.endTurn(); else await this.doRoll();
  }
  botPickCard(p, forced = false) {
    const s = this.s, B = s.board;
    if (isPinned(s, p.id)) return null;
    if (!forced && isStalemateActive(s)) return null;
    const others = s.players.filter(x => x.id !== p.id && !x.finished);
    const leader = [...others].sort((a, b) => b.pos - a.pos)[0];
    const opts = [];
    for (const cid of new Set(p.cards)) {
      const def = CARDS[cid], act = { t: 'USE_CARD', cardId: cid };
      if (!def || def.timing === 'reaction') continue;
      if (def.target === 'player') {
        const chk = getValidTargetsForCard(s, p, cid);
        if (!chk.valid || !chk.targets.length) continue;
        if (cid === 'swap') { if (!forced && (!leader || leader.pos <= p.pos + 3)) continue; act.target = leader ? leader.id : chk.targets[0]; }
        else if (cid === 'lucena') {
          const best = [...chk.targets].sort((a, b) => this.byId(b).pos - this.byId(a).pos)[0];
          act.target = best;
        } else {
          const validLeaders = chk.targets.filter(id => leader && id === leader.id);
          act.target = validLeaders.length ? validLeaders[0] : pick(chk.targets);
        }
      } else if (def.target === 'twoPlayers') {
        const chk = getValidTargetsForCard(s, p, cid);
        if (!chk.valid) continue;
        const sorted = [...chk.targets].sort((a, b) => this.byId(b).pos - this.byId(a).pos);
        act.targets = sorted.slice(0, Math.min(2, sorted.length));
      } else if (def.target === 'tile') {
        if (def.tileKind === 'snake') {
          const sn = B.snakes; if (!sn.length) continue;
          const near = sn.filter(j => j.from > p.pos && j.from <= p.pos + 8);
          act.tile = (near.length ? pick(near) : pick(sn)).from;
        } else if (def.tileKind === 'ladder') {
          const ls = B.ladders; if (!ls.length) continue;
          act.tile = pick(ls).from;
        } else {
          const chk = getValidTargetsForCard(s, p, cid);
          if (!chk.valid || !chk.targets.length) continue;
          act.tile = pick(chk.targets);
        }
      }
      if (cid === 'gambit') {
        const idxSelf = p.cards.indexOf('gambit');
        const otherCards = p.cards.filter((_, i) => i !== idxSelf);
        if (!otherCards.length) continue;
        act.discardCard = otherCards[0];
      }
      if (this.validateCard(p, cid, act.target, act.tile, act.targets, act.discardCard)) continue;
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
      Net.lastToast = Date.now(); toast('Masalah koneksi... Percobaan ulang');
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
    // The host re-reads a small window of recent ids: two players' messages inserted at the same instan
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
const UI = { deadline: 0, rolling: false, target: null, pickCard: null, boardSig: '', tokSig: '', tokens: {}, hopping: {}, hopPromises: {}, dispPos: {}, onEvent };

function toast(msg) {
  const d = document.createElement('div'); d.textContent = msg; $('toast').appendChild(d);
  setTimeout(() => d.remove(), 3200);
}
function menuError(t) { $('menuErr').textContent = t; }
function show(name) {
  ['menu', 'lobby', 'game', 'credits', 'howto'].forEach(n => $('screen-' + n).classList.toggle('hidden', n !== name));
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
  if (t === 'JUMP') {
    const applyJump = () => {
      Sound.onEvent('JUMP', pl);
      UI.dispPos[pl.playerId] = pl.to;   // ular/tangga: geser lewat transisi CSS
      if (S && S.board) renderTokens();
    };
    const pendingHop = UI.hopPromises[pl.playerId];
    if (pendingHop) pendingHop.then(applyJump);
    else applyJump();
  } else {
    Sound.onEvent(t, pl);
  }
  if (pl.msg) addLog(pl.msg, t);
  if (['LOBBY', 'ORDER', 'TURN', 'GAME_OVER'].includes(t)) {
    S.players.forEach(p => { if (!UI.hopping[p.id]) UI.dispPos[p.id] = p.pos; });
  }
  if (t === 'PASSIVE' && pl.to != null) UI.dispPos[pl.playerId] = pl.to;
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
  if (t === 'MOVE') UI.hopPromises[pl.playerId] = hopToken(pl);
  if (t === 'PASSIVE') { if (pl.msg) toast(pl.msg); pulsePassiveToken(pl.playerId); }
  if (t === 'CARD' && pl.playerId !== Net.myId) showCardPop(pl);
  if (t === 'GAME_OVER') showResults();
  renderGame();
}
function pulsePassiveToken(pid) {
  const el = UI.tokens[pid];
  if (!el) return;
  el.classList.remove('passive-hit');
  void el.offsetWidth;
  el.classList.add('passive-hit');
  setTimeout(() => el.classList.remove('passive-hit'), 700);
}
function addLog(msg, cls) {
  const d = document.createElement('div'); d.className = cls || ''; d.textContent = msg;
  const log = $('log'); log.appendChild(d);
  while (log.children.length > 80) log.firstChild.remove();
  log.scrollTop = log.scrollHeight;
}

/* ---------- lobby ---------- */
function rulesText(c) {
  return `Papan ${c.n}×${c.n} · ${c.cards} kartu awal · ` +
    (c.giveAll ? 'kartu baru setiap giliran' : (c.giveOn.length ? `kartu baru saat melempar angka ${c.giveOn.join(', ')}` : 'tanpa tambahan kartu'));
}
function pieceBadge(pieceId, cls = 'piece-ico') {
  const pc = pieceId && PIECES[pieceId];
  return pc ? `<span class="${cls}" title="${esc(pc.name)}: ${esc(pc.desc)}">${pc.svg}</span>` : '';
}
function renderLobby() {
  const host = Net.isHost, c = S.config, dis = host ? '' : 'disabled';
  const m = me();
  $('pcount').textContent = `(${S.players.length}/${MAX_PLAYERS})`;
  $('lobbyPlayers').innerHTML = S.players.map(p => {
    const pc = p.piece && PIECES[p.piece];
    return `
    <div class="prow0"><span class="dot" style="background:${COLORS[p.colorIdx]}"></span>
      ${pieceBadge(p.piece, 'piece-ico sm')}
      <b style="flex:1">${esc(p.name)}${p.id === Net.myId ? ' <span class="mut">(kamu)</span>' : ''}${pc ? ` <span class="mut" style="font-weight:400;font-size:13px">· ${esc(pc.name)}</span>` : ''}</b>
      ${p.id === S.hostId ? '<span title="host">👑</span>' : ''}${p.isBot ? '<span title="bot">🤖</span>' : ''}
      ${host && p.isBot ? `<button class="btn alt sm" data-lobby="kick" data-val="${p.id}">✕</button>` : ''}
    </div>`;
  }).join('');

  const takenByOther = new Set(S.players.filter(p => p.id !== Net.myId && p.piece).map(p => p.piece));
  const piecePicker = `
    <div class="lbl" style="margin-top:14px">Pilih Hero-mu (tiap pemain harus berbeda)</div>
    <div class="piece-grid">
      ${PIECE_IDS.map(id => {
        const pc = PIECES[id], mine = m && m.piece === id, taken = takenByOther.has(id);
        return `<button class="piece-btn ${mine ? 'on' : ''}" data-piece="${id}" ${taken ? 'disabled' : ''} title="${esc(pc.passiveName)}: ${esc(pc.desc)}">
          <span class="piece-ico">${pc.svg}</span>
          <b>${esc(pc.name)}</b>
          <small>${esc(pc.passiveName)}</small>
        </button>`;
      }).join('')}
    </div>
    ${m && m.piece && PIECES[m.piece] ? `<div class="rules" style="margin-top:8px;margin-bottom:0"><b>${esc(PIECES[m.piece].name)} — ${esc(PIECES[m.piece].passiveName)}:</b> ${esc(PIECES[m.piece].desc)}</div>` : ''}`;
  const lpPanel = $('lobbyPlayers').parentElement;
  let ppBox = $('piecePickerBox');
  if (!ppBox) { ppBox = document.createElement('div'); ppBox.id = 'piecePickerBox'; lpPanel.appendChild(ppBox); }
  ppBox.innerHTML = piecePicker;

  const bots = S.players.filter(p => p.isBot).length;
  const chip = (act, val, on) => `<button class="chip ${on ? 'on' : ''}" ${dis} data-lobby="${act}" data-val="${val}">${val}</button>`;
  $('settings').innerHTML = `
    <h3>Pengaturan game ${host ? '' : '<span class="mut" style="font-size:14px">(diatur oleh host)</span>'}</h3>
    <div class="lbl">Mode</div>
    <div class="seg">
      <button class="chip ${c.mode === 'quick' ? 'on' : ''}" ${dis} data-lobby="mode" data-val="quick">⚡ Match cepat</button>
      <button class="chip ${c.mode === 'classic' ? 'on' : ''}" ${dis} data-lobby="mode" data-val="classic">🎲 Klasik</button>
      <button class="chip ${c.mode === 'custom' ? 'on' : ''}" ${dis} data-lobby="mode" data-val="custom">🛠️ Custom</button>
    </div>
    ${c.mode === 'custom' ? `
      <div class="lbl">Ukuran papan (n×n)</div><div class="seg">${CUSTOM_N.map(v => chip('n', v, c.n === v)).join('')}</div>
      <div class="lbl">Kartu awal</div><div class="seg">${CUSTOM_M.map(v => chip('m', v, c.cards === v)).join('')}</div>
      <div class="lbl">Ambil kartu saat melempar angka…</div><div class="seg">${CUSTOM_X.map(v => chip('x', v, c.giveOn.includes(v))).join('')}</div>` : ''}
    <div class="rules">${rulesText(c)}</div>
    <div class="lbl">Bot (mengisi kursi kosong)</div>
    <div class="stepper">
      <button class="btn alt sm" ${dis} data-lobby="botminus" ${bots ? '' : 'disabled'}>−</button><b>${bots}</b>
      <button class="btn alt sm" ${dis} data-lobby="botplus" ${S.players.length >= MAX_PLAYERS ? 'disabled' : ''}>+</button>
    </div>
    ${host ? `<button class="btn big" style="width:100%" data-lobby="start" ${S.players.length < 2 ? 'disabled' : ''}>Mulai game</button>`
           : '<div class="mut" style="text-align:center">Menunggu host memulai game…</div>'}`;
}
function lobbyAction(act, val) {
  if (!Net.isHost || !game || game.s.phase !== 'lobby') return;
  switch (act) {
    case 'mode': game.setMode(val); break;
    case 'n': game.setCustom({ n: +val }); break;
    case 'm': game.setCustom({ cards: +val }); break;
    case 'x': game.toggleX(+val); break;
    case 'botplus': if (!game.addBot()) toast('Room sudah penuh'); break;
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
  const mk = S.tileMarkers || { outposts: [], openFile: null, breakthrough: null };
  const validTiles = (UI.pickCard && UI.pickCard.kind === 'board' && me())
    ? new Set(getValidTargetsForCard(S, me(), UI.pickCard.cardId).targets)
    : null;
  const selTile = UI.pickCard ? UI.pickCard.selectedTile : null;
  const sig = JSON.stringify([n, B.finish, v.S, v.L, mk, !!UI.pickCard && UI.pickCard.cardId, selTile]);
  const svg = $('board');
  if (sig !== UI.boardSig) {
    UI.boardSig = sig;
    svg.setAttribute('viewBox', `0 0 ${n * 100} ${n * 100 + 84}`);
    let o = '';
    for (let t = 1; t <= B.total; t++) {
      const { x, y, row, col } = tileXY(t, n);
      const darkSq = (row + col) % 2 === 0;
      const fill = t === B.finish ? '#ffd166' : `hsl(${(row * 29 + (col % 2) * 24 + 200) % 360} 58% ${darkSq ? 82 : 91}%)`;
      const isPickMode = !!validTiles;
      const isValid = validTiles && validTiles.has(t);
      const cls = isPickMode ? (isValid ? (selTile === t ? 'tile-pick sel' : 'tile-pick') : 'tile-dim') : '';
      const pickAttr = isValid ? `data-pick="${t}"` : '';
      o += `<rect class="${cls}" ${pickAttr} x="${x - 48}" y="${y - 48}" width="96" height="96" rx="12" fill="${fill}" stroke="${darkSq ? 'rgba(34,30,77,0.14)' : 'rgba(255,255,255,0.25)'}" stroke-width="2"/><text class="tnum" x="${x - 40}" y="${y - 28}">${t}</text>`;
    }
    const fp = tileXY(B.finish, n);
    o += `<text x="${fp.x + 8}" y="${fp.y + 16}" font-size="52" text-anchor="middle">🏁</text>`;
    o += `<rect x="6" y="${n * 100 + 8}" width="${n * 100 - 12}" height="68" rx="14" fill="#3a3380"/><text x="${n * 100 / 2}" y="${n * 100 + 66}" text-anchor="middle" font-size="16" fill="#a9a3d6" font-family="Fredoka,sans-serif" font-weight="600">MULAI — semua pemain menunggu di sini</text>`;
    v.L.forEach(j => { o += ladderSVG(j, n); });
    v.S.forEach((j, i) => { o += snakeSVG(j, n, i); });
    // Tile markers
    (mk.outposts || []).forEach(op => {
      const p = tileXY(op.tile, n), owner = pById(op.owner);
      const col = owner ? COLORS[owner.colorIdx] : '#ffd166';
      o += `<g class="tile-mk" pointer-events="none"><circle cx="${p.x + 26}" cy="${p.y - 26}" r="15" fill="${col}" stroke="#fff" stroke-width="2"/><text x="${p.x + 26}" y="${p.y - 21}" font-size="16" text-anchor="middle">⛺</text></g>`;
    });
    if (mk.openFile) {
      const p = tileXY(mk.openFile.tile, n);
      o += `<text class="tile-mk" x="${p.x - 24}" y="${p.y + 34}" font-size="24" text-anchor="middle" pointer-events="none">📂</text>`;
    }
    if (mk.breakthrough) {
      const p = tileXY(mk.breakthrough.tile, n);
      o += `<text class="tile-mk" x="${p.x + 24}" y="${p.y + 34}" font-size="24" text-anchor="middle" pointer-events="none">🚀</text>`;
    }
    $('gStatic').innerHTML = o;
    // pick halos (snake / ladder)
    let h = '';
    if (UI.pickCard && UI.pickCard.kind !== 'board') {
      const list = UI.pickCard.kind === 'snake' ? v.S : v.L;
      list.forEach(j => { const p = tileXY(j.from, n); h += `<circle class="pickhalo" cx="${p.x}" cy="${p.y}" r="34" data-pick="${j.from}"/>`; });
    }
    $('gPick').innerHTML = h;
  }
  renderTokens();
}
function tokenInnerSVG(p) {
  const pc = p.piece && PIECES[p.piece];
  if (!pc) return `<text>${esc([...p.name][0] || '?')}</text>`;
  const inner = pc.svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>$/, '');
  return `<g class="tok-piece" fill="#fff" stroke="#1b1740" stroke-width="1.2" transform="translate(-11,-11) scale(0.6875)">${inner}</g>`;
}
function renderTokens() {
  const B = S.board, n = B.n, g = $('gTok');
  const sig = S.players.map(p => p.id + ':' + p.colorIdx + ':' + (p.piece || '')).join(',') + '|' + n;
  if (sig !== UI.tokSig) {
    UI.tokSig = sig; UI.tokens = {}; UI.hopping = {}; UI.dispPos = {}; g.innerHTML = '';
    S.players.forEach(p => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'g');
      el.setAttribute('class', 'token');
      el.style.transition = 'none';
      el.innerHTML = `<ellipse class="shadow" cy="16" rx="13" ry="4.5" fill="#0005"/><g class="hop"><circle class="body" r="18" fill="${COLORS[p.colorIdx]}" stroke="#fff" stroke-width="3"/>${tokenInnerSVG(p)}</g>`;
      g.appendChild(el); UI.tokens[p.id] = el;
    });
    requestAnimationFrame(() => requestAnimationFrame(() => Object.values(UI.tokens).forEach(el => el.style.transition = '')));
  }
  const byTile = {};
  S.players.forEach(p => {
    const dp = UI.dispPos[p.id] ?? p.pos;          // posisi tampilan, bukan posisi di state
    (byTile[dp] = byTile[dp] || []).push(p);
  });
  const cp = curPlayer();
  Object.keys(byTile).forEach(pos => {
    const list = byTile[pos], m = list.length, c = tileXY(+pos, n);
    list.forEach((p, k) => {
      const ang = (Math.PI * 2 * k) / m - Math.PI / 2, r = m > 1 ? 20 : 0;
      const el = UI.tokens[p.id]; if (!el || UI.hopping[p.id]) return;   // hopping tokens are driven by hopToken()
      el.style.transform = `translate(${c.x + Math.cos(ang) * r}px,${c.y + Math.sin(ang) * r}px)`;
      el.setAttribute('class', 'token' + (cp && cp.id === p.id ? ' cur' : ''));
      el.querySelector('.hop').setAttribute('transform', m > 1 ? 'scale(0.76)' : '');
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
  $('players').innerHTML = list.map(p => {
    const pc = p.piece && PIECES[p.piece];
    return `
    <div class="prow ${p.id === curId ? 'turn' : ''} ${p.finished ? 'done' : ''}">
      <span class="dot" style="background:${COLORS[p.colorIdx]}"></span>
      <div class="pname">${pieceBadge(p.piece, 'piece-ico xs')} ${esc(p.name)}${p.id === Net.myId ? ' <em class="mut">(kamu)</em>' : ''}${p.isBot ? ' 🤖' : ''}${p.id === S.hostId ? ' 👑' : ''}</div>
      <div class="pmeta">${pc ? esc(pc.name) + ' · ' : ''}${p.finished ? (p.lastPlace ? '💀 posisi terakhir' : '🏁 finis #' + p.rank) : (p.pos ? 'petak ' + p.pos : 'di awal') + (p.pos > S.board.finish ? ' · melewati finis' : '')}${p.skip ? ' · ⏭️ melewatkan giliran berikutnya' : ''}</div>
      <div class="pcards">🃏 ${p.cards.length}</div>
    </div>`;
  }).join('');
}
function renderEffects() {
  const f = S.effects.map(e => {
    const c = CARDS[e.type], o = pById(e.owner), tgt = e.target ? pById(e.target) : null;
    const who = tgt && tgt.id !== o.id ? ` → ${esc(tgt.name)}` : '';
    const dur = e.duration === 'round' ? `sampai giliran ${esc(o.name)} berikutnya` : (e.duration === 'untilTargetTurn' ? `sampai giliran ${esc(tgt ? tgt.name : '')} selesai` : 'sampai terpicu');
    return `<span class="fxchip" style="border-color:${COLORS[o.colorIdx]}">${c.icon} ${c.name}${who} · ${dur}</span>`;
  });
  if (S.armed) { const o = pById(S.armed); f.push(`<span class="fxchip" style="border-color:${COLORS[o.colorIdx]}">🥅 Goalposts siap (${esc(o.name)})</span>`); }
  const mk = S.tileMarkers || {};
  (mk.outposts || []).forEach(op => {
    const o = pById(op.owner);
    f.push(`<span class="fxchip" style="border-color:${o ? COLORS[o.colorIdx] : '#ffd166'}">⛺ Outpost @ ${op.tile} (${o ? esc(o.name) : ''})</span>`);
  });
  if (mk.openFile) f.push(`<span class="fxchip">📂 Open file @ ${mk.openFile.tile}</span>`);
  if (mk.breakthrough) f.push(`<span class="fxchip">🚀 Breakthrough @ ${mk.breakthrough.tile}</span>`);
  $('fx').innerHTML = f.length ? f.join('') : '<span class="mut" style="font-size:13px">Tidak ada</span>';
}
function myTurn() { const c = curPlayer(); return !!c && c.id === Net.myId; }
function renderControls() {
  const c = curPlayer(), m = me(), mine = myTurn();
  const btn = $('btnRoll');
  if (S.phase === 'rolloff') $('banner').textContent = 'Melempar dadu untuk menentukan urutan giliran…';
  else if (S.phase === 'ended') $('banner').textContent = 'Game selesai';
  else if (S.reaction) $('banner').textContent = '⏳ Kartu sedang diproses (jendela Zwischenzug)…';
  else if (c) $('banner').textContent = mine ? '👉 Giliranmu!' : `Giliran ${c.name}${c.isBot ? ' (bot)' : ''}`;
  const finished = m && m.finished;
  const zugBlocked = mine && !S.cardUsed && isZugzwang(S, Net.myId) && m && m.cards.some(cid => getValidTargetsForCard(S, m, cid).valid);
  btn.textContent = finished ? '⏩ Akhiri giliran' : '🎲 Lempar dadu';
  btn.dataset.act = finished ? 'end' : 'roll';
  btn.disabled = !(mine && !S.busy && !S.reaction && S.phase === 'playing' && !zugBlocked);
  let hint = '';
  if (S.reaction) hint = 'Menunggu reaksi Zwischenzug…';
  else if (mine && !S.busy) {
    if (zugBlocked) hint = '⏳ Zugzwang aktif — mainkan satu kartu yang sah terlebih dahulu!';
    else hint = finished ? 'Kamu sudah finis — masih bisa memainkan kartu, lalu akhiri giliran.' : (S.cardUsed ? 'Kartu sudah dimainkan — lempar dadunya!' : 'Mainkan satu kartu (boleh dilewati), lalu lempar dadu.');
  }
  $('hint').textContent = hint;
  if (!UI.rolling) $('die').textContent = S.lastRoll ? S.lastRoll.value : '🎲';
}
function renderHand() {
  const m = me(), mine = myTurn(), canUse = mine && !S.busy && !S.cardUsed && S.phase === 'playing' && !Rules.isPinned(S, Net.myId);
  if (!canUse) { UI.target = null; if (UI.pickCard) { UI.pickCard = null; UI.boardSig = ''; renderBoard(); } }
  if (!m || !m.cards.length) { $('hand').innerHTML = '<div class="empty">Tidak ada kartu di tangan.</div>'; return; }
  $('hand').innerHTML = m.cards.map((id, i) => {
    const c = CARDS[id];
    const check = canUse ? getValidTargetsForCard(S, m, id) : { valid: false, reason: '' };
    const enabled = canUse && check.valid;
    const titleAttr = !enabled && check.reason ? `title="${esc(check.reason)}"` : '';
    return `<button class="card rarity-${c.rarity || 'classic'}" data-card="${id}" ${enabled ? '' : 'disabled'} ${titleAttr}>
      <span class="ic">${c.icon}</span><b>${esc(c.name)}</b><small>${esc(c.desc)}</small>
      <span class="tm">${c.timing === 'before' ? 'sebelum melangkah' : (c.timing === 'after' ? 'setelah melangkah' : 'reaksi')}</span></button>`;
  }).join('');
}
function renderTargetBar() {
  const bar = $('targetBar');
  if (S.reaction) {
    const rx = S.reaction, owner = pById(rx.playerId), c = CARDS[rx.cardId], m = me();
    const canCounter = m && m.id !== rx.playerId && m.cards.includes('zwischenzug');
    bar.classList.remove('hidden');
    bar.innerHTML = `<span>${c.icon} <b>${esc(owner ? owner.name : '')}</b> memainkan <b>${esc(c.name)}</b> — <em>Sedang diproses…</em></span>` +
      (canCounter ? '<button class="btn sm" data-act="zwischenzug">✋ Tangkis (Zwischenzug)</button>' : '');
    return;
  }
  if (UI.target) {
    const c = CARDS[UI.target.cardId], m = me();
    if (UI.target.mode === 'discard') {
      const idxSelf = m ? m.cards.indexOf(UI.target.cardId) : -1;
      const others = m ? m.cards.filter((_, i) => i !== idxSelf) : [];
      bar.classList.remove('hidden');
      bar.innerHTML = `<span>${c.icon} <b>${esc(c.name)}</b> — pilih kartu yang akan dibuang:</span>` +
        others.map(cid => `<button class="btn sm" data-discard="${cid}">${CARDS[cid].icon} ${esc(CARDS[cid].name)}</button>`).join('') +
        '<button class="btn alt sm" data-act="cancel">Cancel</button>';
      return;
    }
    const check = m ? getValidTargetsForCard(S, m, UI.target.cardId) : { targets: [] };
    const validSet = new Set(check.targets);
    const allOthers = S.players.filter(p => p.id !== Net.myId);
    const isTwo = UI.target.mode === 'twoPlayers';
    const picked = UI.target.picked || [];
    const needed = Math.min(2, validSet.size);
    bar.classList.remove('hidden');
    bar.innerHTML = `<span>${c.icon} <b>${esc(c.name)}</b> — ${isTwo ? `pilih ${needed} pemain (${picked.length}/${needed})` : 'pilih 1 pemain'}:</span>` +
      allOthers.map(p => {
        const ok = validSet.has(p.id);
        const reason = p.finished ? 'Sudah finis' : (UI.target.cardId === 'playLater' && p.skip ? 'Gilirannya sudah akan dilewati' : (UI.target.cardId === 'skewer' && m && p.pos <= m.pos ? 'Tidak berada di depan' : ''));
        const isSel = picked.includes(p.id);
        return `<button class="btn sm ${isSel ? 'sel-tgt' : ''}" data-target="${p.id}" ${ok ? '' : `disabled title="${esc(reason)}"`} style="background:${COLORS[p.colorIdx]}; color:#111; box-shadow:none">${isSel ? '✓ ' : ''}${esc(p.name)} (${p.pos ? 'petak ' + p.pos : 'awal'})</button>`;
      }).join('') +
      (isTwo && picked.length === needed ? '<button class="btn sm" data-act="confirmTargets">Konfirmasi</button>' : '') +
      '<button class="btn alt sm" data-act="cancel">Cancel</button>';
  } else if (UI.pickCard) {
    const c = CARDS[UI.pickCard.cardId], k = UI.pickCard.kind;
    bar.classList.remove('hidden');
    if (k === 'board') {
      const sel = UI.pickCard.selectedTile;
      bar.innerHTML = `<span>${c.icon} <b>${esc(c.name)}</b> — ${sel != null ? `petak terpilih: <b>${sel}</b>` : 'klik petak yang menyala di papan'}</span>` +
        (sel != null ? '<button class="btn sm" data-act="confirmTile">Konfirmasi</button>' : '') +
        '<button class="btn alt sm" data-act="cancel">Cancel</button>';
    } else {
      bar.innerHTML = `<span>${c.icon} <b>${esc(c.name)}</b> — klik ${k === 'snake' ? 'kepala ular' : 'kaki tangga'} di papan</span>
        <button class="btn sm" data-act="random">🎲 Random</button><button class="btn alt sm" data-act="cancel">Cancel</button>`;
    }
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
  if (def.needsDiscard) UI.target = { cardId, mode: 'discard' };
  else if (def.target === 'none') sendIntent({ t: 'USE_CARD', cardId });
  else if (def.target === 'player') UI.target = { cardId, mode: 'player' };
  else if (def.target === 'twoPlayers') UI.target = { cardId, mode: 'twoPlayers', picked: [] };
  else if (def.target === 'tile') UI.pickCard = { cardId, kind: def.tileKind || 'snake', selectedTile: null };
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
  try {
    const ms = Math.max(70, Math.min(130, 700 / path.length));
    const hop = el.querySelector('.hop'), shadow = el.querySelector('.shadow');
    for (const t of path) {
      if (UI.tokens[id] !== el) return;                       // board was rebuilt (new game / left room)
      const c = tileXY(t, n);
      el.style.transition = `transform ${ms}ms linear`;
      el.style.transform = `translate(${c.x}px,${c.y}px)`;
      hop.animate([{ transform: 'translateY(0)', easing: 'ease-out' }, { transform: 'translateY(-26px)', easing: 'ease-in' }, { transform: 'translateY(0)' }], { duration: ms });
      shadow.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(.55)', opacity: .45 }, { transform: 'scale(1)', opacity: 1 }], { duration: ms });
      Sound.play('hop', 0.4);
      await sleepMs(ms);
    }
    if (UI.tokens[id] !== el) return;
    el.style.transition = '';
    UI.dispPos[id] = pl.to;
    if (S && S.board) renderTokens();                         // settle on the real position (and fan out shared tiles)
  } finally {
    delete UI.hopping[id];
    delete UI.hopPromises[id];
  }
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
  const rounds = pl.rounds.map((r, i) => `<div class="round">${i ? 'Adu ulang' : 'Lemparan'}: ${r.map(x => `${names(x.id)} <b>${x.value}</b>`).join(' · ')}</div>`).join('');
  $('modal').innerHTML = `<h2>🎲 Urutan giliran</h2>${rounds}
    <div class="rank">${pl.order.map((id, i) => `<div><span class="dot" style="background:${COLORS[pById(id).colorIdx]}"></span>${i + 1}. ${names(id)}</div>`).join('')}</div>
    <div class="mut">Angka tertinggi jalan lebih dulu…</div>`;
  $('overlay').classList.remove('hidden');
}
function showResults() {
  const medals = ['🥇', '🥈', '🥉', '4️⃣', '5️⃣'];
  $('modal').innerHTML = `<h2>🏆 Hasil akhir</h2>
    <div class="rank">${S.ranking.map((id, i) => { const p = pById(id); return `<div><span>${p.lastPlace ? '💀' : medals[i]}</span><span class="dot" style="background:${COLORS[p.colorIdx]}"></span><span style="flex:1">${esc(p.name)}${p.id === Net.myId ? ' (kamu)' : ''}</span></div>`; }).join('')}</div>
    ${Net.isHost ? '<button class="btn" data-act="again">Main lagi</button>' : '<div class="mut">Menunggu host…</div>'}
    <button class="btn alt" data-leave style="margin-left:6px">Keluar</button>`;
  $('overlay').classList.remove('hidden');
}

/* ---------- timer bar ---------- */
setInterval(() => {
  if (!S || S.phase !== 'playing') return;
  const bar = $('bar'), left = UI.deadline ? Math.max(0, UI.deadline - performance.now()) : 0;
  bar.firstElementChild.style.width = (UI.deadline ? left / TURN_MS * 100 : 0) + '%';
  bar.classList.toggle('warn', left < 8000);
  if (UI.deadline && myTurn() && !S.busy) $('hint').textContent = `Sisa ${Math.ceil(left / 1000)} detik — ` + (S.cardUsed ? 'lempar dadunya!' : 'mainkan kartu atau lempar dadu.');
}, 200);

/* ---------- DOM wiring ---------- */
document.addEventListener('click', e => {
  const t = e.target;
  const lob = t.closest('[data-lobby]'); if (lob && !lob.disabled) return lobbyAction(lob.dataset.lobby, lob.dataset.val);
  const pc = t.closest('[data-piece]'); if (pc && !pc.disabled) return sendIntent({ t: 'PICK_PIECE', piece: pc.dataset.piece });
  if (t.closest('[data-leave]')) return backToMenu();
  const card = t.closest('[data-card]'); if (card && !card.disabled) return onCardClick(card.dataset.card);
  const disc = t.closest('[data-discard]'); if (disc && UI.target && UI.target.mode === 'discard') return useCardNow({ discardCard: disc.dataset.discard });
  const tg = t.closest('[data-target]');
  if (tg && !tg.disabled && UI.target) {
    if (UI.target.mode === 'twoPlayers') {
      const tid = tg.dataset.target, picked = UI.target.picked;
      const idx = picked.indexOf(tid);
      if (idx >= 0) picked.splice(idx, 1);
      else if (picked.length < 2) picked.push(tid);
      renderTargetBar();
      return;
    }
    return useCardNow({ target: tg.dataset.target });
  }
  const pk = t.closest('[data-pick]');
  if (pk && UI.pickCard) {
    if (UI.pickCard.kind === 'board') {
      UI.pickCard.selectedTile = +pk.dataset.pick;
      renderBoard(); renderTargetBar();
      return;
    }
    return useCardNow({ tile: +pk.dataset.pick });
  }
  const act = t.closest('[data-act]');
  if (act) {
    switch (act.dataset.act) {
      case 'roll': return sendIntent({ t: 'ROLL' });
      case 'end': return sendIntent({ t: 'END_CARD_PHASE' });
      case 'zwischenzug': return sendIntent({ t: 'ZWISCHENZUG' });
      case 'confirmTargets': if (UI.target && UI.target.mode === 'twoPlayers') useCardNow({ targets: [...UI.target.picked] }); return;
      case 'confirmTile': if (UI.pickCard && UI.pickCard.selectedTile != null) useCardNow({ tile: UI.pickCard.selectedTile }); return;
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
  if (code.length !== 5) return menuError('Masukkan kode room 5 karakter.');
  menuError('Menghubungkan…'); joinRoom(getName(), code);
};
$('joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnJoin').click(); });
$('btnCopy').onclick = () => {
  const text = Net.code || '';
  (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(() => toast('Kode room disalin'), () => toast('Kode: ' + text));
};
function getName() {
  const v = $('name').value.trim().slice(0, 16) || 'Pemain';
  try { localStorage.setItem('snm-name', v); } catch (e) {}
  return v;
}
try { $('name').value = localStorage.getItem('snm-name') || ''; } catch (e) {}
/* ---------- floating hero silhouettes (home background) ---------- */
(function initFloatHeroes() {
  const box = $('floatHeroes');
  if (!box) return;
  const spots = [
    { left: '6%', top: '12%', dur: '11s', dy: '-22px', r0: '-10deg', r1: '6deg' },
    { left: '84%', top: '14%', dur: '13s', dy: '-28px', r0: '8deg', r1: '-8deg' },
    { left: '11%', top: '68%', dur: '14s', dy: '-18px', r0: '-6deg', r1: '10deg' },
    { left: '86%', top: '64%', dur: '12s', dy: '-26px', r0: '6deg', r1: '-10deg' },
    { left: '24%', top: '38%', dur: '15s', dy: '-20px', r0: '-12deg', r1: '4deg' },
    { left: '72%', top: '42%', dur: '10s', dy: '-24px', r0: '10deg', r1: '-6deg' }
  ];
  box.innerHTML = PIECE_IDS.map((id, i) => {
    const sp = spots[i % spots.length];
    return `<div class="fhero" style="left:${sp.left};top:${sp.top};--dur:${sp.dur};--dy:${sp.dy};--r0:${sp.r0};--r1:${sp.r1}">${PIECES[id].svg}</div>`;
  }).join('');
})();

/* ---------- card gallery (categorized tabs) ---------- */
const TARGET_LABEL = { none: 'Tanpa target', player: 'Pilih 1 pemain', twoPlayers: 'Pilih 2 pemain', tile: 'Pilih 1 petak', reaction: 'Reaksi' };
let galTab = 'all';
function buildGallery() {
  const tabs = [
    { id: 'all', label: 'Semua', count: CARD_IDS.length },
    { id: 'classic', label: 'Klasik', count: CARDS_BY_RARITY.classic.length },
    { id: 'common', label: 'Umum', count: CARDS_BY_RARITY.common.length },
    { id: 'rare', label: 'Langka', count: CARDS_BY_RARITY.rare.length },
    { id: 'legendary', label: 'Legendaris', count: CARDS_BY_RARITY.legendary.length }
  ];
  $('galTabs').innerHTML = tabs.map(t =>
    `<button class="gal-tab ${galTab === t.id ? 'on' : ''}" data-galtab="${t.id}">${t.label} (${t.count})</button>`
  ).join('');

  const list = galTab === 'all' ? CARD_IDS : (CARDS_BY_RARITY[galTab] || CARD_IDS);
  $('galTrack').innerHTML = list.map(id => {
    const c = CARDS[id];
    const kind = c.duration === 'persistent' ? ['perm', 'Selamanya']
      : c.duration === 'instant' ? ['perm', 'Instan']
      : ['temp', 'Satu putaran'];
    const targetLabel = c.target === 'tile' && c.tileKind
      ? (c.tileKind === 'snake' ? 'Pilih 1 ular' : (c.tileKind === 'ladder' ? 'Pilih 1 tangga' : 'Pilih 1 petak'))
      : (TARGET_LABEL[c.target] || c.target);
    return `<div class="gal-card rarity-${c.rarity || 'classic'}">
      <div class="ic">${c.icon}</div>
      <h3>${esc(c.name)}</h3>
      <p>${esc(c.desc)}</p>
      <div class="gal-tags">
        <span>${c.timing === 'before' ? 'Sebelum' : (c.timing === 'after' ? 'Setelah' : 'Reaksi')}</span>
        <span class="${kind[0]}">${kind[1]}</span>
        <span>${targetLabel}</span>
      </div>
    </div>`;
  }).join('');
  $('galCount').textContent = `${list.length} dari ${CARD_IDS.length} kartu`;
}
function openGallery() { buildGallery(); $('galOverlay').classList.remove('hidden'); $('galTrack').scrollTop = 0; $('galTrack').focus(); }
function closeGallery() { $('galOverlay').classList.add('hidden'); }

/* ---------- Heroes modal ---------- */
const HERO_GUIDE = {
  pawn:   { bestFor: 'Mengejar ketertinggalan saat berada di posisi paling belakang.', weakness: 'Kemampuan pasif hanya bisa dipakai saat berada paling belakang.' },
  knight: { bestFor: 'Menghindari ular saat berada di posisi paling belakang.', weakness: 'Perlindungan hanya ada saat berada paling belakang.' },
  bishop: { bestFor: 'Maju lebih jauh setelah naik tangga.', weakness: 'Mundur lebih jauh jika terkena ular.' },
  rook:   { bestFor: 'Memimpin di depan saat jalur di depan masih lengang.', weakness: 'Kalau papan ramai, langkah maju jadi lebih lambat.' },
  queen:  { bestFor: 'Maju lebih jauh setiap kali beruntung.', weakness: 'Kartu Fibonacci menghilangkan angka 6.' },
  king:   { bestFor: 'Bertahan saat lawan memakai kartu yang mendorong mundur.', weakness: 'Tetap bisa terkena ular dan hukuman dari Rook.' }
};
function buildHeroes() {
  $('heroTrack').innerHTML = PIECE_IDS.map(id => {
    const pc = PIECES[id], g = HERO_GUIDE[id] || { bestFor: '-', weakness: '-' };
    return `<div class="hero-card">
      <div class="hero-head">
        <div class="hero-ico">${pc.svg}</div>
        <div><h3>${esc(pc.name)}</h3><div class="hero-sub">${esc(pc.passiveName)}</div></div>
      </div>
      <p class="hero-passive">${esc(pc.desc)}</p>
      <div class="hero-meta">
        <div><b>Kekuatan :</b> ${esc(g.bestFor)}</div>
        <div><b>Kelemahan :</b> ${esc(g.weakness)}</div>
      </div>
    </div>`;
  }).join('');
}
function openHeroes() { buildHeroes(); $('heroOverlay').classList.remove('hidden'); $('heroTrack').scrollTop = 0; $('heroTrack').focus(); }
function closeHeroes() { $('heroOverlay').classList.add('hidden'); }

document.addEventListener('click', e => {
  const tab = e.target.closest('[data-galtab]');
  if (tab) { galTab = tab.dataset.galtab; buildGallery(); $('galTrack').scrollTop = 0; return; }
  if (e.target.closest('[data-gallery]')) openGallery();
  else if (e.target === $('galOverlay')) closeGallery();
  if (e.target.closest('[data-heroes]')) openHeroes();
  else if (e.target === $('heroOverlay')) closeHeroes();
  if (e.target.closest('[data-credits]')) show('credits');
  if (e.target.closest('[data-credits-back]')) show('menu');
  if (e.target.closest('[data-howto]')) show('howto');
  if (e.target.closest('[data-howto-back]')) show('menu');
});
$('galClose').onclick = closeGallery;
$('heroClose').onclick = closeHeroes;
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!$('galOverlay').classList.contains('hidden')) closeGallery();
    if (!$('heroOverlay').classList.contains('hidden')) closeHeroes();
  }
});

/* ---------- popup when another player uses a card ---------- */
const CARD_POP_MS = 2100;            // keep between 400 and 800
let cardPopTimer = null;
function showCardPop(pl) {
  const who = pById(pl.playerId), c = CARDS[pl.cardId];
  if (!who || !c) return;
  const el = $('cardPop');
  el.style.setProperty('--pc', COLORS[who.colorIdx]);
  el.style.setProperty('--ms', CARD_POP_MS + 'ms');
  el.innerHTML = `<span class="ic">${c.icon}</span>
    <div><b>${esc(who.name)} memainkan<br>${esc(c.name)}</b></div>`;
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