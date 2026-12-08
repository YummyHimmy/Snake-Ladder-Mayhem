'use strict';
(function (root) {
  let _piecesMod = root.PIECES ? { PIECES: root.PIECES, PIECE_IDS: root.PIECE_IDS } : null;
  let _cardsMod = root.CARDS
    ? { CARDS: root.CARDS, CARD_IDS: root.CARD_IDS, CLASSIC_CARD_IDS: root.CLASSIC_CARD_IDS, drawWeightedCard: root.drawWeightedCard }
    : null;
  if (typeof require === 'function' && typeof module !== 'undefined') {
    if (!_piecesMod) _piecesMod = require('./pieces.js');
    if (!_cardsMod) _cardsMod = require('./cards.js');
  }
  const PIECES = _piecesMod.PIECES;
  const PIECE_IDS = _piecesMod.PIECE_IDS;
  const CARDS = _cardsMod.CARDS;
  const CARD_IDS = _cardsMod.CARD_IDS;
  const drawWeightedCard = _cardsMod.drawWeightedCard;

  /* =====================================================================
     CONSTANTS & GLOBAL ANTI-COLLISION RULES (R1 - R13)
     ===================================================================== */
  const MAX_PLAYERS = 5;
  const BOUNCE_BACK = true;
  const TURN_MS = 25000;
  const REACTION_MS = 5000;
  const HAND_CAP = 7; // R10: Max 7 cards in hand; excess drawn cards are burned.
  const COLORS = ['#ef476f', '#4cc9f0', '#06d6a0', '#ffd166', '#b388ff'];
  const FIB_FACES = [1, 1, 2, 3, 5, 8];
  const MODES = {
    quick:   { n: 6,  cards: 2, giveAll: true,  giveOn: [] },
    classic: { n: 10, cards: 3, giveAll: false, giveOn: [2, 3, 5] }
  };
  const CUSTOM_N = [6, 8, 10, 12, 14];
  const CUSTOM_M = [1, 2, 3, 4, 5];
  const CUSTOM_X = [1, 2, 3, 4, 5, 6, 8];
  const BOT_NAMES = ['Ada Bot', 'Turing Bot', 'Hopper Bot', 'Lovelace Bot', 'Knuth Bot'];

  const GLOBAL_RULES = Object.freeze({
    R1_NON_DICE_NO_TRIGGERS: true,
    R2_NON_DICE_CLAMP_FINISH_MINUS_1: true,
    R3_FINISHED_PLAYER_RESTRICTIONS: true,
    R4_ATOMIC_MULTI_TARGET_SNAPSHOT: true,
    R5_BACKWARD_CARD_HIERARCHY: ['lucena', 'king', 'normal'],
    R6_BOOLEAN_REFRESH_NUMERIC_STACK: true,
    R7_ROUND_DURATION_UNTIL_OWNER_NEXT_TURN: true,
    R8_PIN_OVERRIDES_ZUGZWANG: true,
    R9_NO_VALID_TARGET_DISABLED: true,
    R10_HAND_CAP: 7,
    R11_CANCELLED_CARD_CONSUMED: true,
    R12_PRIORITY_ORDER: ['zwischenzug', 'stalemate', 'lucena', 'pin', 'fifo'],
    R13_STALEMATE_FREEZES_CARDS_NOT_PASSIVES: true
  });

  const clone = o => JSON.parse(JSON.stringify(o));
  const rowOf = (t, n) => Math.floor((t - 1) / n);
  const defaultRng = n => Math.floor(Math.random() * n);
  const pickWith = (arr, rng = defaultRng) => arr[rng(arr.length)];

  function ensureMarkers(s) {
    if (!s.tileMarkers) s.tileMarkers = { outposts: [], openFile: null, breakthrough: null };
    if (!s.tileMarkers.outposts) s.tileMarkers.outposts = [];
    return s.tileMarkers;
  }

  /* ---------- board generation ---------- */
  function genJump(total, n, used, kind, finish, rng = defaultRng) {
    const hi = (finish || total) - 1;
    if (hi < 4) return null;
    for (let k = 0; k < 300; k++) {
      const a = 2 + rng(hi - 1), b = 2 + rng(hi - 1);
      if (a === b || used.has(a) || used.has(b)) continue;
      const lo = Math.min(a, b), up = Math.max(a, b);
      if (rowOf(up, n) - rowOf(lo, n) < 1 || up - lo < Math.ceil(n / 2)) continue;
      used.add(a); used.add(b);
      return kind === 'snake' ? { from: up, to: lo } : { from: lo, to: up };
    }
    return null;
  }

  function genBoard(n, rng = defaultRng) {
    const total = n * n, count = Math.max(3, Math.floor(n * 0.7));
    const used = new Set([1, total]);
    const snakes = [], ladders = [];
    for (let i = 0; i < count; i++) {
      const s = genJump(total, n, used, 'snake', total, rng); if (s) snakes.push(s);
      const l = genJump(total, n, used, 'ladder', total, rng); if (l) ladders.push(l);
    }
    return { n, total, snakes, ladders, finish: total };
  }

  function usedTiles(B) {
    const u = new Set([1, B.total, B.finish]);
    B.snakes.concat(B.ladders).forEach(j => { u.add(j.from); u.add(j.to); });
    return u;
  }

  function rollOff(ids, rounds, rng = defaultRng) {
    const r = ids.map(id => ({ id, value: 1 + rng(6) }));
    rounds.push(r);
    const vals = [...new Set(r.map(x => x.value))].sort((a, b) => b - a);
    const out = [];
    for (const v of vals) {
      const grp = r.filter(x => x.value === v).map(x => x.id);
      out.push(...(grp.length === 1 ? grp : rollOff(grp, rounds, rng)));
    }
    return out;
  }

  /* =====================================================================
     HELPERS & GLOBAL RULE ENFORCEMENT
     ===================================================================== */
  function byId(s, id) {
    return s.players.find(p => p.id === id) || null;
  }

  function curPlayer(s) {
    if (!s.order || !s.order.length) return null;
    return byId(s, s.order[s.turnIdx]);
  }

  function isStalemateActive(s) {
    return !!(s.effects && s.effects.some(e => e.type === 'stalemate'));
  }

  function activeEffectsFor(s, moverId) {
    if (isStalemateActive(s)) return []; // R13(a)
    return (s.effects || []).filter(e => e.mode === 'before' || e.owner !== moverId);
  }

  function hasEffect(s, type, targetId = null, moverId = null) {
    const list = moverId ? activeEffectsFor(s, moverId) : (isStalemateActive(s) ? [] : (s.effects || []));
    return list.some(e => e.type === type && (targetId == null || e.target === targetId));
  }

  function isPinned(s, playerId) {
    return hasEffect(s, 'pin', playerId);
  }

  function isZugzwang(s, playerId) {
    if (isPinned(s, playerId)) return false; // R8
    return hasEffect(s, 'zugzwang');
  }

  function hasLucena(s, playerId) {
    return hasEffect(s, 'lucena', playerId);
  }

  function clampNonDicePos(pos, finish, allowFinish = false) {
    const maxTile = allowFinish ? finish : Math.max(0, finish - 1);
    return Math.max(0, Math.min(maxTile, pos));
  }

  function capBackwardByCard(s, playerId, steps) {
    if (steps <= 0) return 0;
    if (hasLucena(s, playerId)) return 0;
    const p = byId(s, playerId);
    if (p && p.piece === 'king') return Math.min(1, steps);
    return steps;
  }

  function getLastPlacePlayerIds(s) {
    const active = s.players.filter(p => !p.finished);
    if (active.length < 2) return [];
    const minPos = Math.min(...active.map(p => p.pos));
    return active.filter(p => p.pos === minPos).map(p => p.id);
  }

  function getLeadingActiveOpponents(s, playerId) {
    const others = s.players.filter(p => p.id !== playerId && !p.finished);
    if (!others.length) return [];
    const maxPos = Math.max(...others.map(p => p.pos));
    return others.filter(p => p.pos === maxPos);
  }

  function isPlayerInFront(s, playerId) {
    const p = byId(s, playerId);
    if (!p || p.finished) return false;
    const others = s.players.filter(o => o.id !== playerId && !o.finished);
    if (!others.length) return true;
    const maxOther = Math.max(...others.map(o => o.pos));
    return p.pos >= maxOther;
  }

  /* =====================================================================
     EFFECTIVE BOARD (Layered System)
     ===================================================================== */
  function getEffectiveBoard(s, moverId = null) {
    const B = s.board;
    if (!B) return { S: [], L: [], fx: [] };
    const activeFx = moverId ? activeEffectsFor(s, moverId) : (isStalemateActive(s) ? [] : (s.effects || []));
    const fxTypes = activeFx.map(e => e.type);
    const has = t => fxTypes.includes(t);
    const inv = a => a.map(j => ({ from: j.to, to: j.from }));

    const so = B.snakes.map(j => ({ from: j.from, to: j.to }));
    const lo = B.ladders.map(j => ({ from: j.from, to: j.to }));

    const convs = activeFx.filter(e => e.type === 'justLadder' || e.type === 'snakeNoLadder');
    const latestConv = convs.length ? convs[convs.length - 1].type : null;
    const s2l = latestConv === 'justLadder';
    const l2s = latestConv === 'snakeNoLadder';

    let S = [].concat(s2l ? [] : so, l2s ? inv(lo) : []);
    let L = [].concat(l2s ? [] : lo, s2l ? inv(so) : []);

    if (has('nothingness')) { S = []; L = []; }
    if (has('extinction')) S = [];
    if (has('noWayUp')) L = [];

    return { S, L, fx: fxTypes };
  }

  /* =====================================================================
     CARD VALIDATION & TARGETS (Pure)
     ===================================================================== */
  function getValidTargetsForCard(s, p, cardId) {
    const B = s.board, def = CARDS[cardId];
    if (!def) return { valid: false, reason: 'Unknown card', targets: [] };
    if (def.timing === 'reaction') return { valid: false, reason: 'Reaction only', targets: [] };

    if (cardId === 'gambit') {
      if (p.cards.length < 2) return { valid: false, reason: 'No cards to discard', targets: [] };
      const others = s.players.filter(o => o.id !== p.id && !o.finished);
      if (!others.length) return { valid: false, reason: 'No active opponents', targets: [] };
      if (!p.finished && isPlayerInFront(s, p.id)) return { valid: false, reason: 'You are in front', targets: [] };
      return { valid: true, reason: null, targets: p.cards.filter((_, idx) => idx !== p.cards.indexOf('gambit')) };
    }

    if (cardId === 'checkmate') {
      const others = s.players.filter(o => o.id !== p.id && !o.finished);
      if (!others.length) return { valid: false, reason: 'No active opponents', targets: [] };
      if (!p.finished && isPlayerInFront(s, p.id)) return { valid: false, reason: 'You are in front', targets: [] };
      return { valid: true, reason: null, targets: [] };
    }

    if (cardId === 'desperado') {
      if (p.finished) return { valid: false, reason: 'Finished players cannot roll', targets: [] };
      if (!getLastPlacePlayerIds(s).includes(p.id)) return { valid: false, reason: 'Only playable in last place', targets: [] };
      return { valid: true, reason: null, targets: [] };
    }

    if (cardId === 'perpetualCheck') {
      if (s.turnNo <= s.order.length) return { valid: false, reason: 'Cannot play in round 1', targets: [] };
      const hasAnyHist = s.players.some(o => o.id !== p.id && !o.finished && o.prevDie != null);
      if (!hasAnyHist) return { valid: false, reason: 'No die history yet', targets: [] };
      return { valid: true, reason: null, targets: [] };
    }

    if (def.target === 'player') {
      const opts = s.players.filter(t => {
        if (t.id === p.id || t.finished) return false; // R3
        if (cardId === 'playLater' && t.skip) return false;
        if (cardId === 'skewer' && t.pos <= p.pos) return false;
        return true;
      });
      if (!opts.length) {
        return { valid: false, reason: cardId === 'skewer' ? 'No opponent ahead of you' : 'No valid player targets', targets: [] };
      }
      if (cardId === 'swap' && p.finished) return { valid: false, reason: 'Finished players cannot swap', targets: [] };
      return { valid: true, reason: null, targets: opts.map(t => t.id) };
    }

    if (def.target === 'twoPlayers') {
      const opts = s.players.filter(t => t.id !== p.id && !t.finished);
      const minT = def.minTargets || 1;
      if (opts.length < minT) {
        return { valid: false, reason: `Need at least ${minT} active opponent${minT > 1 ? 's' : ''}`, targets: [] };
      }
      return { valid: true, reason: null, targets: opts.map(t => t.id) };
    }

    if (cardId === 'goalposts' && p.finished) {
      return { valid: false, reason: 'The goalposts move with your die roll', targets: [] };
    }

    if (def.target === 'tile') {
      if (cardId === 'hercules') {
        if (!B.snakes.length) return { valid: false, reason: 'There are no snakes to remove', targets: [] };
        return { valid: true, reason: null, targets: B.snakes.map(j => j.from) };
      }
      if (cardId === 'seeYouLadder') {
        if (!B.ladders.length) return { valid: false, reason: 'There are no ladders to remove', targets: [] };
        return { valid: true, reason: null, targets: B.ladders.map(j => j.from) };
      }
      if (cardId === 'outpost' || cardId === 'openFile') {
        const tiles = [];
        for (let t = 1; t <= B.total; t++) if (t !== B.finish) tiles.push(t);
        if (!tiles.length) return { valid: false, reason: 'No valid tiles', targets: [] };
        return { valid: true, reason: null, targets: tiles };
      }
      if (cardId === 'breakthrough') {
        const limit = B.finish - 10;
        const tiles = [];
        for (let t = 1; t < limit; t++) tiles.push(t);
        if (!tiles.length) return { valid: false, reason: 'Finish is too close for Breakthrough', targets: [] };
        return { valid: true, reason: null, targets: tiles };
      }
    }

    if (cardId === 'hydras' && !genJump(B.total, B.n, usedTiles(B), 'snake', B.finish)) {
      return { valid: false, reason: 'No room for another snake', targets: [] };
    }
    if (cardId === 'jacob' && !genJump(B.total, B.n, usedTiles(B), 'ladder', B.finish)) {
      return { valid: false, reason: 'No room for another ladder', targets: [] };
    }

    return { valid: true, reason: null, targets: [] };
  }

  function validateCard(s, p, cardId, target, tile, targets = null, discardCard = null) {
    if (isPinned(s, p.id)) return 'You are Pinned and cannot play cards this turn';
    const def = CARDS[cardId];
    if (!def) return 'Unknown card';
    const check = getValidTargetsForCard(s, p, cardId);
    if (!check.valid) return check.reason;

    if (cardId === 'gambit') {
      const idxSelf = p.cards.indexOf('gambit');
      const otherCards = p.cards.filter((_, i) => i !== idxSelf);
      if (!discardCard || !otherCards.includes(discardCard)) return 'Choose another card to discard';
    }

    if (def.target === 'player') {
      const t = byId(s, target);
      if (!t || t.id === p.id) return 'Choose another player';
      if (t.finished) return 'That player already finished';
      if (cardId === 'playLater' && t.skip) return 'That player is already skipped';
      if (cardId === 'skewer' && t.pos <= p.pos) return 'Target must be ahead of you';
    }

    if (def.target === 'twoPlayers') {
      const list = Array.isArray(targets) ? targets : (target ? [target] : []);
      const unique = [...new Set(list)];
      const avail = s.players.filter(t => t.id !== p.id && !t.finished);
      const needed = Math.min(2, avail.length);
      if (unique.length < (def.minTargets || 1) || unique.length !== needed) {
        return `Choose ${needed} active opponent${needed > 1 ? 's' : ''}`;
      }
      for (const tid of unique) {
        const t = byId(s, tid);
        if (!t || t.id === p.id || t.finished) return 'Invalid target player';
      }
    }

    if (def.target === 'tile') {
      if (cardId === 'hercules' && tile != null && !s.board.snakes.some(j => j.from === tile)) return 'Pick a snake head';
      if (cardId === 'seeYouLadder' && tile != null && !s.board.ladders.some(j => j.from === tile)) return 'Pick a ladder foot';
      if ((cardId === 'outpost' || cardId === 'openFile') && (tile == null || tile < 1 || tile > s.board.total || tile === s.board.finish)) {
        return 'Pick a board tile (not tile 0 or finish)';
      }
      if (cardId === 'breakthrough' && (tile == null || tile < 1 || tile >= s.board.finish - 10)) {
        return 'Pick a tile < finish - 10';
      }
    }
    return null;
  }

  function removeJump(list, tile, rng = defaultRng) {
    if (!list.length) return null;
    const j = (tile != null ? list.find(x => x.from === tile) : null) || pickWith(list, rng);
    if (j) list.splice(list.indexOf(j), 1);
    return j;
  }

  function addOrRefreshEffect(s, eff) {
    if (eff.type === 'tempo' || eff.type === 'blunder') {
      s.effects.push(eff);
      return;
    }
    const idx = s.effects.findIndex(e => e.type === eff.type && (e.target || null) === (eff.target || null));
    if (idx >= 0) s.effects.splice(idx, 1);
    s.effects.push(eff);
  }

  // Helper to move a player backward by card effect (R2, R5)
  function moveBackwardByCard(s, targetPlayer, steps, events) {
    const capped = capBackwardByCard(s, targetPlayer.id, steps);
    if (capped === 0) {
      if (hasLucena(s, targetPlayer.id)) {
        events.push({ type: 'info', player: targetPlayer.id, msg: `🛡️ ${targetPlayer.name}'s Lucena blocks backward movement!` });
      }
      return 0;
    }
    const from = targetPlayer.pos;
    const to = Math.max(0, from - capped);
    if (to !== from) {
      targetPlayer.pos = to;
      events.push({ type: 'move', player: targetPlayer.id, from, to, nonDice: true });
    }
    return from - to;
  }

  // Helper to move a player forward by card effect (R2)
  function moveForwardByCard(s, targetPlayer, steps, events) {
    const from = targetPlayer.pos;
    const to = clampNonDicePos(from + steps, s.board.finish, false);
    if (to !== from) {
      targetPlayer.pos = to;
      events.push({ type: 'move', player: targetPlayer.id, from, to, nonDice: true });
    }
    return to - from;
  }

  function drawCardsForPlayer(s, targetPlayer, count, events, rng = defaultRng) {
    let drawnCount = 0;
    for (let i = 0; i < count; i++) {
      if (targetPlayer.cards.length < HAND_CAP) {
        const cid = drawWeightedCard(rng);
        targetPlayer.cards.push(cid);
        drawnCount++;
        events.push({ type: 'card_gained', player: targetPlayer.id, cardId: cid, msg: `🃏 ${targetPlayer.name} drew a power-up card` });
      } else {
        events.push({ type: 'card_burned', player: targetPlayer.id, msg: `🔥 ${targetPlayer.name}'s hand is full (${HAND_CAP}) — drawn card burned` });
      }
    }
    return drawnCount;
  }

  // Consumes card from hand (and Battery if applicable). Returns { consumedBattery, mult }.
  function consumePlayedCard(s, pid, cardId, discardCard = null) {
    const p = byId(s, pid);
    const idx = p.cards.indexOf(cardId);
    if (idx >= 0) p.cards.splice(idx, 1);
    if (cardId === 'gambit' && discardCard) {
      const di = p.cards.indexOf(discardCard);
      if (di >= 0) p.cards.splice(di, 1);
    }
    s.cardUsed = true;

    let mult = 1;
    if (!isStalemateActive(s)) {
      const batIdx = s.effects.findIndex(e => e.type === 'battery' && e.owner === pid);
      if (batIdx >= 0) {
        s.effects.splice(batIdx, 1);
        mult = 2;
      }
    }
    return mult;
  }

  function applyCard(s, pid, cardId, target, tile, rng = defaultRng, extra = {}) {
    const events = [];
    const p = byId(s, pid), B = s.board, def = CARDS[cardId];
    const mult = extra.alreadyConsumed ? (extra.mult || 1) : consumePlayedCard(s, pid, cardId, extra.discardCard || null);
    const targets = extra.targets || (target ? [target] : []);

    // R13(c): During Stalemate, newly played cards fizzle with no effect
    if (isStalemateActive(s)) {
      const msg = `${def.icon} ${p.name} played “${def.name}” — fizzled due to Stalemate!`;
      events.push({ type: 'card', player: pid, cardId, fizzled: true, msg });
      return { state: s, events };
    }

    let msg = `${def.icon} ${p.name} played “${def.name}”${mult > 1 ? ' (2× Battery!)' : ''}`;
    switch (cardId) {
      case 'goalposts':
        s.armed = p.id;
        msg += ' — the finish will shift when they roll!';
        break;
      case 'swap': {
        const t = byId(s, target);
        const pFrom = p.pos, tFrom = t.pos;
        p.pos = clampNonDicePos(tFrom, B.finish, hasLucena(s, p.id));
        t.pos = clampNonDicePos(pFrom, B.finish, hasLucena(s, t.id));
        events.push({ type: 'move', player: p.id, from: pFrom, to: p.pos, nonDice: true });
        events.push({ type: 'move', player: t.id, from: tFrom, to: t.pos, nonDice: true });
        msg += ` and swapped places with ${t.name}`;
        break;
      }
      case 'playLater': {
        const t = byId(s, target);
        t.skip = true;
        msg += ` — ${t.name} skips their next turn`;
        break;
      }
      case 'hercules':
        for (let k = 0; k < mult; k++) removeJump(B.snakes, k === 0 ? tile : null, rng);
        msg += ` — ${mult > 1 ? 'snakes removed' : 'a snake is gone'}`;
        break;
      case 'jacob':
        for (let k = 0; k < mult; k++) {
          const l = genJump(B.total, B.n, usedTiles(B), 'ladder', B.finish, rng);
          if (l) B.ladders.push(l);
        }
        msg += ` — ${mult > 1 ? 'new ladders appear' : 'a new ladder appears'}`;
        break;
      case 'hydras':
      case 'seeYouLadder':
      case 'zugzwang':
      case 'stalemate':
        s.pending.push({ type: cardId, owner: p.id, tile, mult });
        msg += ' (takes effect after their move)';
        break;

      // ===== NEW CHESS CARDS =====
      case 'enPassant': {
        const t = byId(s, target);
        moveBackwardByCard(s, t, 1 * mult, events);
        if (!p.finished) moveForwardByCard(s, p, 1 * mult, events);
        msg += ` — ${t.name} -${1 * mult}, ${p.name} +${1 * mult}`;
        break;
      }
      case 'gambit': {
        const leaders = getLeadingActiveOpponents(s, p.id);
        const tgt = leaders.length ? leaders[0] : null;
        if (tgt) {
          moveBackwardByCard(s, tgt, 3 * mult, events);
          msg += ` — discarded a card, ${tgt.name} -${3 * mult}`;
        }
        break;
      }
      case 'pin': {
        const t = byId(s, target);
        addOrRefreshEffect(s, { type: 'pin', owner: p.id, target: t.id, mode: 'sebelum', duration: 'untilTargetTurn' });
        msg += ` — ${t.name} cannot play cards on their next turn`;
        break;
      }
      case 'fork': {
        const names = [];
        targets.forEach(tid => {
          const t = byId(s, tid);
          if (t && !t.finished) {
            moveBackwardByCard(s, t, 2 * mult, events);
            names.push(t.name);
          }
        });
        msg += ` — ${names.join(' & ')} -${2 * mult}`;
        break;
      }
      case 'skewer': {
        // R4: Snapshot positions sebelum moving anyone
        const t = byId(s, target);
        const snapPos = new Map(s.players.map(pl => [pl.id, pl.pos]));
        const tPos = snapPos.get(t.id);
        const below = s.players.filter(pl => !pl.finished && snapPos.get(pl.id) < tPos);
        let maxBelowPos = -1;
        below.forEach(pl => { if (snapPos.get(pl.id) > maxBelowPos) maxBelowPos = snapPos.get(pl.id); });
        const pushers = below.filter(pl => snapPos.get(pl.id) === maxBelowPos);

        moveBackwardByCard(s, t, 2 * mult, events);
        pushers.forEach(pl => moveForwardByCard(s, pl, 2 * mult, events));
        msg += ` — ${t.name} -${2 * mult}` + (pushers.length ? `, ${pushers.map(x => x.name).join(' & ')} +${2 * mult}` : '');
        break;
      }
      case 'blunder':
        s.effects.push({ type: 'blunder', owner: p.id, target: p.id, amount: 2 * mult, mode: 'sebelum', duration: 'once' });
        msg += ` — next roll -${2 * mult}`;
        break;
      case 'tempo':
        s.effects.push({ type: 'tempo', owner: p.id, target: p.id, amount: 1 * mult, mode: 'sebelum', duration: 'once' });
        msg += ` — next roll +${1 * mult}`;
        break;
      case 'opening':
        s.players.forEach(pl => drawCardsForPlayer(s, pl, 1 * mult, events, rng));
        msg += ` — everyone draws ${1 * mult} card${mult > 1 ? 's' : ''}`;
        break;
      case 'castling': {
        const [idA, idB] = targets;
        const a = byId(s, idA), b = byId(s, idB);
        if (a && b) {
          const aFrom = a.pos, bFrom = b.pos;
          a.pos = clampNonDicePos(bFrom, B.finish, hasLucena(s, a.id));
          b.pos = clampNonDicePos(aFrom, B.finish, hasLucena(s, b.id));
          events.push({ type: 'move', player: a.id, from: aFrom, to: a.pos, nonDice: true });
          events.push({ type: 'move', player: b.id, from: bFrom, to: b.pos, nonDice: true });
          msg += ` — ${a.name} and ${b.name} swapped positions`;
        }
        break;
      }
      case 'check': {
        const t = byId(s, target);
        addOrRefreshEffect(s, { type: 'check', owner: p.id, target: t.id, mode: 'sebelum', duration: 'once' });
        msg += ` — ${t.name} is in Check!`;
        break;
      }
      case 'pawnStorm': {
        // R4: Snapshot positions
        const myPos = p.pos;
        const behind = s.players.filter(pl => !pl.finished && pl.id !== p.id && pl.pos < myPos);
        const ahead = s.players.filter(pl => !pl.finished && pl.id !== p.id && pl.pos > myPos);
        behind.forEach(pl => moveForwardByCard(s, pl, 1 * mult, events));
        ahead.forEach(pl => moveBackwardByCard(s, pl, 1 * mult, events));
        msg += ` — behind +${1 * mult}, ahead -${1 * mult}`;
        break;
      }
      case 'outpost': {
        const mk = ensureMarkers(s);
        mk.outposts = mk.outposts.filter(o => o.owner !== p.id);
        mk.outposts.push({ owner: p.id, tile });
        msg += ` — placed Outpost on tile ${tile}`;
        break;
      }
      case 'desperado':
        addOrRefreshEffect(s, { type: 'desperado', owner: p.id, target: p.id, mode: 'sebelum', duration: 'once' });
        msg += ' — next roll uses 2 dice!';
        break;
      case 'openFile': {
        const mk = ensureMarkers(s);
        mk.openFile = { owner: p.id, tile };
        msg += ` — marked Open file on tile ${tile}`;
        break;
      }
      case 'perpetualCheck':
        s.players.forEach(pl => {
          if (pl.id !== p.id && !pl.finished) {
            addOrRefreshEffect(s, { type: 'perpetualCheck', owner: p.id, target: pl.id, mode: 'sebelum', duration: 'once' });
          }
        });
        msg += ' — all opponents repeat their previous die result!';
        break;
      case 'checkmate': {
        const leaders = getLeadingActiveOpponents(s, p.id);
        const tgt = leaders.length ? leaders[0] : null;
        if (tgt) moveBackwardByCard(s, tgt, tgt.pos, events);
        if (!p.finished) moveForwardByCard(s, p, 2 * mult, events);
        msg += ` — ${tgt ? tgt.name + ' pushed back, ' : ''}${p.name} +${2 * mult}`;
        break;
      }
      case 'endgame':
        s.players.forEach(pl => { pl.cards = []; });
        msg += ' — all hands burned!';
        break;
      case 'battery':
        addOrRefreshEffect(s, { type: 'battery', owner: p.id, target: p.id, mode: 'sebelum', duration: 'once' });
        msg += ' — next card played has 2× numeric power!';
        break;
      case 'lucena': {
        const t = byId(s, target);
        addOrRefreshEffect(s, { type: 'lucena', owner: p.id, target: t.id, mode: 'sebelum', duration: 'round' });
        msg += ` — ${t.name} is protected by Lucena`;
        break;
      }
      case 'breakthrough': {
        const mk = ensureMarkers(s);
        mk.breakthrough = { owner: p.id, tile };
        msg += ` — marked Breakthrough on tile ${tile}`;
        break;
      }
      default:
        addOrRefreshEffect(s, {
          type: cardId,
          owner: p.id,
          mode: def.timing,
          duration: def.duration,
          target: target || null
        });
        break;
    }

    events.unshift({ type: 'card', player: pid, cardId, target: target || null, targets, tile: tile ?? null, msg });
    return { state: s, events };
  }

  /* =====================================================================
     TURN PIPELINE STEPS (0 - 7)
     ===================================================================== */

  // Step 0: Turn start
  function stepTurnStart(s) {
    const events = [];
    const p = curPlayer(s);
    if (!p) return { state: s, events };

    s.cardUsed = false;
    s.turnRoll = null;
    s.armed = null;

    const stalemate = isStalemateActive(s);
    if (stalemate) {
      const ownerStale = s.effects.filter(e => e.type === 'stalemate' && e.owner === p.id);
      if (ownerStale.length) {
        s.effects = s.effects.filter(e => !(e.type === 'stalemate' && e.owner === p.id));
        events.push({ type: 'effects_end', player: p.id, msg: `⌛ ${p.name}'s Stalemate ended — effects resume!` });
      }
    } else {
      const gone = s.effects.filter(e => e.owner === p.id && e.duration === 'round');
      if (gone.length) {
        s.effects = s.effects.filter(e => !(e.owner === p.id && e.duration === 'round'));
        events.push({ type: 'effects_end', player: p.id, msg: `⌛ ${p.name}'s card effect${gone.length > 1 ? 's' : ''} wore off` });
      }
    }

    events.push({ type: 'turn', player: p.id, msg: `${p.name}'s turn` });
    return { state: s, events };
  }

  // Step 1: Passive Pawn
  function stepPassivePawn(s) {
    const events = [];
    const p = curPlayer(s);
    if (!p || p.finished || p.piece !== 'pawn') return { state: s, events };
    const lastIds = getLastPlacePlayerIds(s);
    if (lastIds.includes(p.id)) {
      const from = p.pos;
      const to = clampNonDicePos(from + 1, s.board.finish, false);
      if (to !== from) {
        p.pos = to;
        events.push({ type: 'passive', player: p.id, piece: 'pawn', from, to, msg: `♟️ ${p.name}'s Pawn marches +1 tile (${from} → ${to})` });
        events.push({ type: 'move', player: p.id, from, to, nonDice: true });
      }
    }
    return { state: s, events };
  }

  function settleFinishers(s, events) {
    for (const id of s.order) {
      const q = byId(s, id);
      if (q && !q.finished && q.pos > 0 && q.pos === s.board.finish) {
        q.finished = true;
        s.finishedOrder.push(q.id);
        q.rank = s.finishedOrder.length;
        events.push({ type: 'finish', player: q.id, rank: q.rank, msg: `🏁 ${q.name} finished in place #${q.rank}!` });

        // Lucena bonus: if target finishes while Lucena is active (not paused), owner finishes right below them
        if (!isStalemateActive(s)) {
          const luc = s.effects.find(e => e.type === 'lucena' && e.target === q.id);
          if (luc) {
            const owner = byId(s, luc.owner);
            if (owner && !owner.finished) {
              owner.finished = true;
              s.finishedOrder.push(owner.id);
              owner.rank = s.finishedOrder.length;
              events.push({ type: 'finish', player: owner.id, rank: owner.rank, msg: `🛡️ ${owner.name} finishes in place #${owner.rank} via Lucena!` });
            }
          }
        }
      }
    }
  }

  // Step 3, 4, 5: Dice calculation, Movement, Passives, Tile Markers
  function stepDiceAndMove(s, diceValues = null, rng = defaultRng) {
    const events = [];
    const p = curPlayer(s);
    if (!p || p.finished) return { state: s, events };

    const B = s.board;
    const J = getEffectiveBoard(s, p.id);
    const fx = J.fx;
    const fib = fx.includes('fibonacci');
    const back = fx.includes('wishBack');
    const stalemate = isStalemateActive(s);

    const desperadoIdx = stalemate ? -1 : s.effects.findIndex(e => e.type === 'desperado' && e.target === p.id);
    const desperado = desperadoIdx >= 0;
    if (desperado) s.effects.splice(desperadoIdx, 1);

    const knightWasLast = p.piece === 'knight' && getLastPlacePlayerIds(s).includes(p.id);

    // 3a. Base die value & Perpetual Check
    let rawSum, d1, d2 = null;
    const perpIdx = stalemate ? -1 : s.effects.findIndex(e => e.type === 'perpetualCheck' && e.target === p.id);
    if (perpIdx >= 0) {
      s.effects.splice(perpIdx, 1);
      if (p.prevDie != null) {
        rawSum = p.prevDie;
        d1 = rawSum;
        events.push({ type: 'info', player: p.id, msg: `🔁 ${p.name} repeats previous die (${rawSum}) via Perpetual check` });
      }
    }
    if (rawSum == null) {
      const faces = fib ? FIB_FACES : [1, 2, 3, 4, 5, 6];
      const rollOne = idx => (diceValues && diceValues[idx] != null) ? diceValues[idx] : pickWith(faces, rng);
      d1 = rollOne(0);
      d2 = desperado ? rollOne(1) : null;
      rawSum = desperado ? (d1 + d2) : d1;
    }

    // 3e. Record cardDrawRoll sebelum Tempo/Blunder
    const cardDrawRoll = rawSum;
    p.prevDie = rawSum;
    s.turnRoll = cardDrawRoll;

    // 3c. Tempo / Blunder (consumed on use)
    let mod = 0;
    if (!stalemate) {
      const keep = [];
      for (const e of s.effects) {
        if (e.target === p.id && e.type === 'tempo') mod += (e.amount || 1);
        else if (e.target === p.id && e.type === 'blunder') mod -= (e.amount || 2);
        else keep.push(e);
      }
      s.effects = keep;
    }
    let moveSteps = Math.max(1, rawSum + mod);

    // 3d. Direction & King/Lucena cap for Wish I could turn back time
    let dir = back ? -1 : 1;
    if (back) {
      moveSteps = capBackwardByCard(s, p.id, moveSteps);
      if (moveSteps === 0 && hasLucena(s, p.id)) {
        events.push({ type: 'info', player: p.id, msg: `🛡️ ${p.name}'s Lucena blocks backward movement!` });
      }
    }

    s.lastRoll = { playerId: p.id, value: rawSum, d1, d2 };
    events.push({
      type: 'roll',
      player: p.id,
      value: rawSum,
      d1,
      d2,
      cardDrawRoll,
      fib,
      back,
      desperado,
      msg: `🎲 ${p.name} rolled ${desperado ? `${d1}+${d2}=${rawSum}` : rawSum}${fib ? ' (Fibonacci die)' : ''}${back ? ' — moving BACK' : ''}`
    });

    // Moving the goalposts
    if (s.armed === p.id) {
      const f0 = B.finish;
      let nf;
      if (back) nf = Math.max(1, f0 - moveSteps);
      else {
        nf = f0 + moveSteps;
        if (nf > B.total) nf = Math.max(1, B.total - (nf - B.total));
      }
      let note = '';
      const fj = J.L.find(j => j.from === nf) || J.S.find(j => j.from === nf);
      if (fj) {
        note = ` and slides ${nf} → ${fj.to} on a ${J.L.includes(fj) ? 'ladder' : 'snake'}`;
        nf = fj.to;
      }
      B.finish = nf;
      s.armed = null;
      events.push({
        type: 'goalposts',
        player: p.id,
        from: f0,
        finish: nf,
        msg: `🥅 The finish tile moves ${back ? 'back' : 'forward'} (${f0} → ${nf})${note}`
      });
      settleFinishers(s, events);
    }

    if (!p.finished) {
      const from = p.pos;

      // Queen passive
      let queenBonus = 0;
      if (p.piece === 'queen') {
        if (d1 === 6) queenBonus += 2;
        if (desperado && d2 === 6) queenBonus += 2;
        if (queenBonus > 0) {
          events.push({
            type: 'passive',
            player: p.id,
            piece: 'queen',
            bonus: queenBonus,
            msg: `👑 ${p.name}'s Queen surges +${queenBonus} extra tiles!`
          });
        }
      }

      const totalSteps = moveSteps + queenBonus;
      let to = dir === -1 ? Math.max(0, from - totalSteps) : from + totalSteps;

      // Rook passive
      if (p.piece === 'rook' && dir === 1 && totalSteps > 0) {
        const passed = s.players.filter(other =>
          other.id !== p.id && !other.finished && other.pos > from && other.pos < to
        ).length;
        if (passed > 0) {
          to = Math.max(1, to - passed);
          events.push({
            type: 'passive',
            player: p.id,
            piece: 'rook',
            penalty: passed,
            msg: `🏰 ${p.name}'s Rook passed ${passed} player${passed > 1 ? 's' : ''} (-${passed} tile${passed > 1 ? 's' : ''})`
          });
        }
      }

      // Clamp / Bounce
      let bounceTile = null;
      if (dir === 1 && from > B.finish) {
        if (to > B.total) {
          bounceTile = B.total;
          to = BOUNCE_BACK ? Math.max(0, B.total - (to - B.total)) : B.total;
        }
      } else if (dir === 1 && to > B.finish) {
        if (BOUNCE_BACK) {
          bounceTile = B.finish;
          to = Math.max(0, B.finish - (to - B.finish));
        } else {
          to = B.finish;
        }
      }

      p.pos = to;
      events.push({
        type: 'move',
        player: p.id,
        from,
        to,
        bounceAt: bounceTile,
        msg: bounceTile != null
          ? `↩️ ${p.name} bounced off ${bounceTile === B.total && from > B.finish ? 'the end of the board' : 'the finish'} back to ${to}`
          : ''
      });

      if (to > 0 && to === B.finish) {
        settleFinishers(s, events);
      } else if (to > 0) {
        // Step 5a: Snakes / Ladders + Knight / Bishop
        const lad = J.L.find(j => j.from === to);
        const snk = J.S.find(j => j.from === to);
        const jmp = lad || snk;
        if (jmp) {
          let dest = jmp.to;
          if (snk && knightWasLast) {
            dest = Math.max(1, jmp.from - 1);
            p.pos = dest;
            events.push({
              type: 'passive',
              player: p.id,
              piece: 'knight',
              from: to,
              to: dest,
              msg: `🐴 ${p.name}'s Knight leaps off the snake (${to} → ${dest})`
            });
            events.push({
              type: 'jump',
              player: p.id,
              kind: 'snake',
              from: to,
              to: dest,
              msg: `🐍 ${p.name} grazed a snake: ${to} → ${dest}`
            });
          } else {
            p.pos = dest;
            events.push({
              type: 'jump',
              player: p.id,
              kind: lad ? 'ladder' : 'snake',
              from: to,
              to: dest,
              msg: `${lad ? '🪜' : '🐍'} ${p.name} hit a ${lad ? 'ladder' : 'snake'}: ${to} → ${dest}`
            });

            if (p.piece === 'bishop') {
              const bFrom = dest;
              if (lad && dest < B.finish) {
                const bTo = Math.min(B.finish - 1, dest + 1);
                if (bTo !== dest) {
                  p.pos = bTo;
                  events.push({
                    type: 'passive',
                    player: p.id,
                    piece: 'bishop',
                    from: bFrom,
                    to: bTo,
                    msg: `⛪ ${p.name}'s Bishop drifts +1 above the ladder (${bFrom} → ${bTo})`
                  });
                }
              } else if (snk) {
                const bTo = Math.max(1, dest - 1);
                if (bTo !== dest) {
                  p.pos = bTo;
                  events.push({
                    type: 'passive',
                    player: p.id,
                    piece: 'bishop',
                    from: bFrom,
                    to: bTo,
                    msg: `⛪ ${p.name}'s Bishop slides -1 past the snake (${bFrom} → ${bTo})`
                  });
                }
              }
            }
          }
          if (p.pos === B.finish) settleFinishers(s, events);
        }

        // Step 5b: Tile markers (Outpost, Open file, Breakthrough) — inactive during Stalemate
        if (!p.finished && !stalemate) {
          const mk = ensureMarkers(s);
          // Outpost
          const op = mk.outposts.find(o => o.tile === p.pos && o.owner !== p.id);
          if (op) {
            const moved = moveBackwardByCard(s, p, 1, events);
            if (moved > 0) {
              events.push({ type: 'marker', marker: 'outpost', player: p.id, tile: op.tile, msg: `⛺ ${p.name} hit an Outpost on tile ${op.tile} (-${moved})` });
            }
          }
          // Open file
          if (mk.openFile && mk.openFile.tile === p.pos) {
            mk.openFile = null;
            events.push({ type: 'marker', marker: 'openFile', player: p.id, tile: p.pos, msg: `📂 ${p.name} claimed Open file on tile ${p.pos}!` });
            drawCardsForPlayer(s, p, 1, events, rng);
          }
          // Breakthrough
          if (mk.breakthrough && mk.breakthrough.tile === p.pos) {
            mk.breakthrough = null;
            const targetTile = Math.max(1, B.finish - 10);
            if (p.pos < targetTile) {
              const fromB = p.pos;
              p.pos = clampNonDicePos(targetTile, B.finish, false);
              events.push({ type: 'marker', marker: 'breakthrough', player: p.id, from: fromB, to: p.pos, msg: `🚀 ${p.name} triggered Breakthrough (${fromB} → ${p.pos})!` });
              events.push({ type: 'move', player: p.id, from: fromB, to: p.pos, nonDice: true });
            } else {
              events.push({ type: 'marker', marker: 'breakthrough', player: p.id, msg: `🚀 ${p.name} triggered Breakthrough (already past ${targetTile})` });
            }
          }
        }
      }
    }

    return { state: s, events };
  }

  // Step 6 & 7: Check trigger, card draw, AFTER queue, Pin expiry, deadlock, end game
  function stepAfterMove(s, rng = defaultRng) {
    const events = [];
    const p = curPlayer(s);
    if (!p) return { state: s, events, gameOver: false };

    const stalemate = isStalemateActive(s);

    // Step 6a: Check marking this player (after their move & landing)
    if (!p.finished && !stalemate && s.turnRoll != null) {
      const chkIdx = s.effects.findIndex(e => e.type === 'check' && e.target === p.id);
      if (chkIdx >= 0) {
        s.effects.splice(chkIdx, 1);
        const backSteps = Math.ceil(s.turnRoll / 2);
        const moved = moveBackwardByCard(s, p, backSteps, events);
        events.push({ type: 'info', player: p.id, msg: `🎯 ${p.name} was in Check — moved back ${moved} tile${moved === 1 ? '' : 's'}` });
      }
    }

    // Expire Pin on this player at end of their turn (unless Stalemate paused it)
    if (!stalemate) {
      s.effects = s.effects.filter(e => !(e.type === 'pin' && e.target === p.id));
    }

    if (s.finishedOrder.length >= s.players.length - 1) {
      return finishGame(s, events);
    }

    // Deadlock breaker
    const live = s.players.filter(x => !x.finished);
    if (live.length && live.every(x => x.pos > s.board.finish)) {
      const nf = Math.min(...live.map(x => x.pos));
      s.board.finish = nf;
      events.push({
        type: 'goalposts',
        finish: nf,
        msg: `🥅 Everyone left is past the finish — it springs forward to tile ${nf}`
      });
      settleFinishers(s, events);
      if (s.finishedOrder.length >= s.players.length - 1) {
        return finishGame(s, events);
      }
    }

    // Step 6b: Card draw (uses s.turnRoll = cardDrawRoll)
    const cfg = s.config;
    const shouldDraw = cfg.giveAll || (s.turnRoll != null && cfg.giveOn.includes(s.turnRoll));
    if (shouldDraw) {
      drawCardsForPlayer(s, p, 1, events, rng);
    }

    // Step 6c: Pending AFTER effects owned by current player
    const mine = s.pending.filter(x => x.owner === p.id);
    s.pending = s.pending.filter(x => x.owner !== p.id);
    for (const a of mine) {
      const B = s.board;
      const owner = byId(s, a.owner);
      const mult = a.mult || 1;
      if (a.type === 'hydras') {
        for (let k = 0; k < mult; k++) {
          const sn = genJump(B.total, B.n, usedTiles(B), 'snake', B.finish, rng);
          if (sn) B.snakes.push(sn);
        }
        events.push({ type: 'board', player: a.owner, msg: `🐉 ${mult > 1 ? 'New snakes rise' : 'A new snake rises'} (${owner.name}'s Hydras)` });
      } else if (a.type === 'seeYouLadder') {
        for (let k = 0; k < mult; k++) removeJump(B.ladders, k === 0 ? a.tile : null, rng);
        events.push({ type: 'board', player: a.owner, msg: `👋 ${mult > 1 ? 'Ladders are gone' : 'A ladder is gone'} (${owner.name}'s “See you ladder!”)` });
      } else if (a.type === 'zugzwang') {
        addOrRefreshEffect(s, { type: 'zugzwang', owner: a.owner, mode: 'sebelum', duration: 'round' });
        events.push({ type: 'info', player: a.owner, msg: `⏳ Zugzwang is now active for one round!` });
      } else if (a.type === 'stalemate') {
        addOrRefreshEffect(s, { type: 'stalemate', owner: a.owner, mode: 'sebelum', duration: 'round' });
        events.push({ type: 'info', player: a.owner, msg: `🧊 Stalemate! All card effects & markers are frozen for one round.` });
      }
    }
    s.armed = null;

    return { state: s, events, gameOver: false };
  }

  function finishGame(s, events) {
    s.players.filter(p => !p.finished).forEach(p => {
      p.finished = true;
      s.finishedOrder.push(p.id);
      p.rank = s.finishedOrder.length;
      p.lastPlace = true;
    });
    s.ranking = [...s.finishedOrder];
    s.phase = 'ended';
    events.push({ type: 'game_over', msg: 'Game over!' });
    return { state: s, events, gameOver: true };
  }

  function stepAdvanceTurn(s) {
    const events = [];
    let skipped, guard = 0;
    do {
      s.turnIdx = (s.turnIdx + 1) % s.order.length;
      const pl = curPlayer(s);
      skipped = false;
      if (pl && pl.skip) {
        pl.skip = false;
        skipped = true;
        events.push({ type: 'skip', player: pl.id, msg: `⏭️ ${pl.name}'s turn is skipped` });
      }
    } while (skipped && ++guard < 20);
    s.turnNo++;
    return { state: s, events };
  }

  /* =====================================================================
     FULL PURE TURN RESOLVER
     actions = { card?: { cardId, target?, targets?, tile?, discardCard? }, reaction?: { playerId }, dice?: number[] }
     ===================================================================== */
  function resolveTurn(inputState, actions = {}, rng = defaultRng) {
    const s = clone(inputState);
    const allEvents = [];

    const s0 = stepTurnStart(s);
    allEvents.push(...s0.events);

    const p = curPlayer(s);
    if (!p) return { state: s, events: allEvents };

    if (!p.finished) {
      const s1 = stepPassivePawn(s);
      allEvents.push(...s1.events);
    }

    // Step 2: Card phase + optional Zwischenzug reaction
    if (actions.card && !s.cardUsed) {
      const { cardId, target, targets, tile, discardCard } = actions.card;
      const err = validateCard(s, p, cardId, target, tile, targets, discardCard);
      if (!err) {
        const reactor = actions.reaction ? byId(s, actions.reaction.playerId) : null;
        if (reactor && reactor.id !== p.id && !isStalemateActive(s) && reactor.cards.includes('zwischenzug')) {
          // R11: Played card & Battery are consumed, reactor's Zwischenzug is consumed, no effects run
          consumePlayedCard(s, p.id, cardId, discardCard);
          const zi = reactor.cards.indexOf('zwischenzug');
          reactor.cards.splice(zi, 1);
          allEvents.push({
            type: 'zwischenzug',
            player: reactor.id,
            cancelledPlayer: p.id,
            cardId,
            msg: `✋ ${reactor.name} countered ${p.name}'s “${CARDS[cardId].name}” with Zwischenzug!`
          });
        } else {
          const sc = applyCard(s, p.id, cardId, target, tile, rng, { targets, discardCard });
          allEvents.push(...sc.events);
        }
      }
    }

    // Step 3-5: Dice & move
    if (!p.finished) {
      const sm = stepDiceAndMove(s, actions.dice || null, rng);
      allEvents.push(...sm.events);
    }

    // Step 6-7: After move & advance
    const sa = stepAfterMove(s, rng);
    allEvents.push(...sa.events);
    if (!sa.gameOver) {
      const sv = stepAdvanceTurn(s);
      allEvents.push(...sv.events);
    }

    return { state: s, events: allEvents };
  }

  const api = {
    MAX_PLAYERS, BOUNCE_BACK, TURN_MS, REACTION_MS, HAND_CAP, COLORS, FIB_FACES,
    MODES, CUSTOM_N, CUSTOM_M, CUSTOM_X, BOT_NAMES, GLOBAL_RULES,
    PIECES, PIECE_IDS, CARDS, CARD_IDS, drawWeightedCard,
    clone, rowOf, genJump, genBoard, usedTiles, rollOff,
    byId, curPlayer, isStalemateActive, activeEffectsFor, hasEffect,
    isPinned, isZugzwang, hasLucena, clampNonDicePos, capBackwardByCard,
    getLastPlacePlayerIds, getLeadingActiveOpponents, isPlayerInFront, getEffectiveBoard,
    getValidTargetsForCard, validateCard, consumePlayedCard, applyCard,
    stepTurnStart, stepPassivePawn, stepDiceAndMove, stepAfterMove, stepAdvanceTurn,
    resolveTurn
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Rules = api;
})(typeof globalThis !== 'undefined' ? globalThis : window);
