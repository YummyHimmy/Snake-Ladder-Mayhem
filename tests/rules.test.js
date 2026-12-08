'use strict';
const assert = require('assert');
const R = require('../rules.js');

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log(`PASS: ${name}`);
}

function makeState(players, opts = {}) {
  return {
    phase: 'playing',
    config: opts.config || { mode: 'classic', n: 10, cards: 3, giveAll: false, giveOn: [2, 3, 5] },
    players: players.map((p, i) => ({
      id: p.id || ('p' + (i + 1)),
      name: p.name || ('P' + (i + 1)),
      isBot: !!p.isBot,
      colorIdx: i,
      piece: p.piece || 'pawn',
      pos: p.pos ?? 0,
      finished: !!p.finished,
      rank: p.rank || 0,
      skip: !!p.skip,
      prevDie: p.prevDie ?? null,
      cards: p.cards ? [...p.cards] : []
    })),
    order: players.map((p, i) => p.id || ('p' + (i + 1))),
    turnIdx: opts.turnIdx || 0,
    turnNo: opts.turnNo || 1,
    cardUsed: false,
    armed: null,
    effects: opts.effects ? R.clone(opts.effects) : [],
    pending: opts.pending ? R.clone(opts.pending) : [],
    tileMarkers: opts.tileMarkers ? R.clone(opts.tileMarkers) : { outposts: [], openFile: null, breakthrough: null },
    board: opts.board || {
      n: 10,
      total: 100,
      finish: 100,
      snakes: [{ from: 25, to: 5 }, { from: 60, to: 15 }],
      ladders: [{ from: 10, to: 30 }, { from: 95, to: 99 }]
    },
    lastRoll: null,
    turnRoll: null,
    finishedOrder: opts.finishedOrder ? [...opts.finishedOrder] : [],
    ranking: []
  };
}

// 1. Pawn: +1 only if last place; ties all get +1; does not trigger snake
test('1. Pawn passive: last place, ties, and non-dice no snake trigger', () => {
  // Tied for last at 24 -> Pawn moves 24 -> 25 (snake head!), does NOT slide, then rolls 1 -> 26
  const s = makeState([
    { piece: 'pawn', pos: 24 },
    { piece: 'king', pos: 24 },
    { piece: 'queen', pos: 40 }
  ]);
  const r1 = R.resolveTurn(s, { dice: [1] });
  assert.strictEqual(r1.state.players[0].pos, 26);
  assert(r1.events.some(e => e.type === 'passive' && e.piece === 'pawn'));

  // Not last place -> no +1
  const s2 = makeState([{ piece: 'pawn', pos: 20 }, { piece: 'king', pos: 10 }]);
  const r2 = R.resolveTurn(s2, { dice: [2] });
  assert.strictEqual(r2.state.players[0].pos, 22);
  assert(!r2.events.some(e => e.type === 'passive' && e.piece === 'pawn'));
});

// 2. Knight: last place on snake head -> drop 1; not last place -> normal tail
test('2. Knight passive: last place drops 1 on snake, non-last slides to tail', () => {
  const sLast = makeState([{ piece: 'knight', pos: 20 }, { piece: 'pawn', pos: 30 }]);
  const rLast = R.resolveTurn(sLast, { dice: [5] }); // lands on snake 25->5
  assert.strictEqual(rLast.state.players[0].pos, 24);

  const sNotLast = makeState([{ piece: 'knight', pos: 20 }, { piece: 'pawn', pos: 10 }]);
  const rNotLast = R.resolveTurn(sNotLast, { dice: [5] });
  assert.strictEqual(rNotLast.state.players[0].pos, 5);
});

// 3. Rook: passes 2 players -> -2 penalty; does not apply when Wish active
test('3. Rook passive: -1 per passed active player forward; inactive on Wish', () => {
  const s = makeState([
    { piece: 'rook', pos: 5 },
    { piece: 'pawn', pos: 7 },
    { piece: 'king', pos: 9 },
    { piece: 'queen', pos: 9, finished: true } // finished doesn't count
  ]);
  const r = R.resolveTurn(s, { dice: [5] }); // 5+5=10, passes 2 active -> 8 (misses ladder at 10)
  assert.strictEqual(r.state.players[0].pos, 8);

  const sWish = makeState([
    { piece: 'rook', pos: 15, cards: ['wishBack'] },
    { piece: 'pawn', pos: 12 },
    { piece: 'king', pos: 13 }
  ]);
  const rWish = R.resolveTurn(sWish, { card: { cardId: 'wishBack' }, dice: [5] }); // 15-5=10, no Rook penalty
  assert.strictEqual(rWish.state.players[0].pos, 30); // hits ladder 10->30!
});

// 4. Queen: die 6 -> +2; with Fibonacci never triggers
test('4. Queen passive: +2 on 6, never with Fibonacci', () => {
  const s = makeState([{ piece: 'queen', pos: 1 }, { piece: 'pawn', pos: 20 }]);
  const r = R.resolveTurn(s, { dice: [6] });
  assert.strictEqual(r.state.players[0].pos, 9); // 1 + 6 + 2

  const sFib = makeState([{ piece: 'queen', pos: 1, cards: ['fibonacci'] }, { piece: 'pawn', pos: 20 }]);
  const rFib = R.resolveTurn(sFib, { card: { cardId: 'fibonacci' }, dice: [5] });
  assert.strictEqual(rFib.state.players[0].pos, 6);
  assert(!rFib.events.some(e => e.type === 'passive' && e.piece === 'queen'));
});

// 5. King: Fork / Check / Wish backward movement capped at 1
test('5. King passive: Fork, Check, and Wish capped at 1 tile backward', () => {
  // Fork (-2) -> King only -1
  let s = makeState([
    { piece: 'pawn', pos: 1, cards: ['fork'] },
    { piece: 'king', pos: 20 }
  ]);
  let r = R.resolveTurn(s, { card: { cardId: 'fork', targets: ['p2'] }, dice: [2] });
  assert.strictEqual(r.state.players[1].pos, 19);

  // Check (ceil(6/2)=3) -> King only -1
  s = makeState([
    { piece: 'pawn', pos: 1, cards: ['check'] },
    { piece: 'king', pos: 20 }
  ]);
  r = R.resolveTurn(s, { card: { cardId: 'check', target: 'p2' }, dice: [2] });
  r = R.resolveTurn(r.state, { dice: [6] }); // King rolls 6: 20->26, Check -3 capped to -1 -> 25 -> snake 25->5? Wait: 25 is snake head, non-dice Check doesn't trigger snake!
  assert.strictEqual(r.state.players[1].pos, 25);

  // Wish -> King only -1
  s = makeState([{ piece: 'king', pos: 20, cards: ['wishBack'] }, { piece: 'pawn', pos: 5 }]);
  r = R.resolveTurn(s, { card: { cardId: 'wishBack' }, dice: [5] });
  assert.strictEqual(r.state.players[0].pos, 19);
});

// 6. Lucena + Checkmate -> target does not move back, attacker still +2
test('6. Lucena protects against Checkmate; attacker still +2', () => {
  const s = makeState([
    { piece: 'pawn', pos: 10, cards: ['lucena'] },
    { piece: 'queen', pos: 50 },
    { piece: 'rook', pos: 5, cards: ['checkmate'] }
  ]);
  let r = R.resolveTurn(s, { card: { cardId: 'lucena', target: 'p2' }, dice: [1] });
  r = R.resolveTurn(r.state, { dice: [1] }); // p2 moves 50->51
  r = R.resolveTurn(r.state, { card: { cardId: 'checkmate' }, dice: [1] }); // p3 Checkmate: p2 immune, p3 +2 (5->7) +1 = 8
  assert.strictEqual(r.state.players[1].pos, 51);
  assert.strictEqual(r.state.players[2].pos, 8);
});

// 7. Lucena target finishes -> Lucena owner finishes right below them
test('7. Lucena target finishes -> owner finishes right below', () => {
  const s = makeState([
    { piece: 'pawn', pos: 10, cards: ['lucena'] },
    { piece: 'queen', pos: 98 },
    { piece: 'rook', pos: 5 }
  ]);
  let r = R.resolveTurn(s, { card: { cardId: 'lucena', target: 'p2' }, dice: [1] });
  r = R.resolveTurn(r.state, { dice: [2] }); // p2: 98 + 2 = 100 (finish #1) -> p1 finishes #2!
  assert.strictEqual(r.state.players[1].finished, true);
  assert.strictEqual(r.state.players[1].rank, 1);
  assert.strictEqual(r.state.players[0].finished, true);
  assert.strictEqual(r.state.players[0].rank, 2);
});

// 8. Snake no ladder + Just ladder -> latest wins; Nothingness beats both
test('8. Effective board: latest conversion wins; Nothingness overrides both', () => {
  const s = makeState([{ piece: 'pawn', pos: 1 }, { piece: 'king', pos: 2 }], {
    effects: [
      { type: 'justLadder', owner: 'p2', mode: 'sebelum', duration: 'round' },
      { type: 'snakeNoLadder', owner: 'p2', mode: 'sebelum', duration: 'round' }
    ]
  });
  let eb = R.getEffectiveBoard(s, 'p1');
  assert.strictEqual(eb.L.length, 0);
  assert.strictEqual(eb.S.length, 4); // 2 snakes + 2 inverted ladders

  s.effects.push({ type: 'nothingness', owner: 'p2', mode: 'sebelum', duration: 'round' });
  eb = R.getEffectiveBoard(s, 'p1');
  assert.strictEqual(eb.L.length, 0);
  assert.strictEqual(eb.S.length, 0);
});

// 9. Stalemate: new cards fizzle, old effects paused then resumed with same duration, passives still run
test('9. Stalemate pauses effects, fizzles new cards, preserves passives', () => {
  let s = makeState([
    { piece: 'pawn', pos: 10, cards: ['stalemate'] },
    { piece: 'queen', pos: 20, cards: ['tempo'] }
  ], {
    effects: [{ type: 'wishBack', owner: 'p2', mode: 'sebelum', duration: 'round' }]
  });
  // p1 plays stalemate (AFTER) and rolls 1 (wishBack active on p1 -> 10-1=9), then Stalemate activates
  let r = R.resolveTurn(s, { card: { cardId: 'stalemate' }, dice: [1] });
  assert(R.isStalemateActive(r.state));
  // p2's turn: wishBack is PAUSED (does not expire at p2's turn start!), Tempo fizzles, Queen passive +2 still works!
  r = R.resolveTurn(r.state, { card: { cardId: 'tempo' }, dice: [6] });
  assert.strictEqual(r.state.players[1].pos, 28); // 20 + 6 + 2
  assert(r.events.some(e => e.type === 'card' && e.fizzled));
  assert(r.state.effects.some(e => e.type === 'wishBack'));
  // Back to p1's turn start: Stalemate ends, wishBack resumes with remaining duration!
  const s0 = R.stepTurnStart(r.state);
  assert(!R.isStalemateActive(s0.state));
  assert(s0.state.effects.some(e => e.type === 'wishBack'));
});

// 10. Zugzwang + Pin -> Pinned player not forced; empty hand skipped
test('10. Zugzwang + Pin: Pinned player cannot play, empty hand skipped', () => {
  const s = makeState([
    { piece: 'pawn', pos: 1, cards: ['tempo'] },
    { piece: 'king', pos: 2, cards: [] }
  ], {
    effects: [
      { type: 'zugzwang', owner: 'p2', mode: 'sebelum', duration: 'round' },
      { type: 'pin', owner: 'p2', target: 'p1', mode: 'sebelum', duration: 'untilTargetTurn' }
    ]
  });
  assert.strictEqual(R.isPinned(s, 'p1'), true);
  assert.strictEqual(R.isZugzwang(s, 'p1'), false); // Pin overrides Zugzwang
  assert.strictEqual(R.validateCard(s, s.players[0], 'tempo'), 'You are Pinned and cannot play cards this turn');
  // Empty hand on p2 under Zugzwang: resolveTurn still rolls cleanly
  const s2 = R.clone(s);
  s2.turnIdx = 1;
  const r2 = R.resolveTurn(s2, { dice: [3] });
  assert.strictEqual(r2.state.players[1].pos, 5);
});

// 11. Zwischenzug cancels queued AFTER card; Battery still consumed
test('11. Zwischenzug cancels AFTER card and consumes Battery', () => {
  const s = makeState([
    { piece: 'pawn', pos: 10, cards: ['stalemate'] },
    { piece: 'king', pos: 20, cards: ['zwischenzug'] }
  ], {
    effects: [{ type: 'battery', owner: 'p1', mode: 'sebelum', duration: 'once' }]
  });
  const r = R.resolveTurn(s, {
    card: { cardId: 'stalemate' },
    reaction: { playerId: 'p2' },
    dice: [4]
  });
  assert.strictEqual(r.state.players[0].cards.length, 0);
  assert.strictEqual(r.state.players[1].cards.length, 0);
  assert(!R.isStalemateActive(r.state));
  assert(!r.state.effects.some(e => e.type === 'battery'));
});

// 12. Desperado + Tempo/Blunder -> sum 2 dice, then modifier, min 1
test('12. Desperado with Tempo/Blunder', () => {
  const s = makeState([
    { piece: 'pawn', pos: 5, cards: ['desperado'] },
    { piece: 'king', pos: 30 }
  ], {
    effects: [{ type: 'blunder', owner: 'p1', target: 'p1', amount: 2, mode: 'sebelum', duration: 'once' }]
  });
  // Pawn +1 (5->6), Desperado (2 dice: 1+1=2), Blunder (-2) -> max(1, 0) = 1 -> 6+1 = 7
  const r = R.resolveTurn(s, { card: { cardId: 'desperado' }, dice: [1, 1] });
  assert.strictEqual(r.state.players[0].pos, 7);
});

// 13. Perpetual check round 1 invalid; round 2 repeats each player's previous die
test('13. Perpetual check round 1 blocked, round 2 repeats previous dice', () => {
  const s1 = makeState([
    { piece: 'pawn', pos: 1, cards: ['perpetualCheck'] },
    { piece: 'king', pos: 1 }
  ], { turnNo: 1 });
  assert.strictEqual(R.validateCard(s1, s1.players[0], 'perpetualCheck'), 'Cannot play in round 1');

  const s2 = makeState([
    { piece: 'pawn', pos: 1, cards: ['perpetualCheck'], prevDie: 3 },
    { piece: 'king', pos: 5, prevDie: 4 }
  ], { turnNo: 3 });
  let r = R.resolveTurn(s2, { card: { cardId: 'perpetualCheck' }, dice: [2] });
  // p2's turn: even if dice=[6] passed, Perpetual check forces prevDie=4 -> 5+4=9
  r = R.resolveTurn(r.state, { dice: [6] });
  assert.strictEqual(r.state.players[1].pos, 9);
});

// 14. Pawn Storm / Skewer use snapshot; finished players unaffected
test('14. Pawn Storm & Skewer snapshot + finished players unaffected', () => {
  const s = makeState([
    { piece: 'pawn', pos: 15, cards: ['pawnStorm'] },
    { piece: 'rook', pos: 10 },
    { piece: 'queen', pos: 20 },
    { piece: 'king', pos: 100, finished: true }
  ]);
  let r = R.resolveTurn(s, { card: { cardId: 'pawnStorm' }, dice: [1] });
  assert.strictEqual(r.state.players[1].pos, 11); // behind -> +1
  assert.strictEqual(r.state.players[2].pos, 19); // ahead -> -1
  assert.strictEqual(r.state.players[3].pos, 100); // finished unaffected

  const sSk = makeState([
    { piece: 'pawn', pos: 10, cards: ['skewer'] },
    { piece: 'rook', pos: 12 },
    { piece: 'queen', pos: 15 }
  ]);
  // Skewer on p3(15): p3 -2 (15->13), directly below p3 is p2(12) -> p2 +2 (12->14)
  r = R.resolveTurn(sSk, { card: { cardId: 'skewer', target: 'p3' }, dice: [1] });
  assert.strictEqual(r.state.players[1].pos, 14);
  assert.strictEqual(r.state.players[2].pos, 13);
});

// 15. Breakthrough/Outpost/Open file not triggered by non-dice movement
test('15. Tile markers ignore non-dice movement', () => {
  const s = makeState([
    { piece: 'pawn', pos: 1, cards: ['enPassant'] },
    { piece: 'king', pos: 19 }
  ], {
    tileMarkers: {
      outposts: [{ owner: 'p2', tile: 2 }],
      openFile: { owner: 'p2', tile: 2 },
      breakthrough: { owner: 'p2', tile: 2 }
    }
  });
  // p1 (Pawn +1: 1->2? No, Pawn is last place so 1->2 non-dice!), then En Passant: 2->3.
  // Let's test non-Pawn so only En Passant moves 1->2 (non-dice), then dice [3] moves 2->5!
  s.players[0].piece = 'queen';
  const r = R.resolveTurn(s, { card: { cardId: 'enPassant', target: 'p2' }, dice: [3] });
  // En Passant moved p1 1->2 (non-dice): none of Outpost/OpenFile/Breakthrough at tile 2 should trigger!
  assert.strictEqual(r.state.players[0].pos, 5);
  assert.strictEqual(r.state.tileMarkers.openFile.tile, 2);
  assert.strictEqual(r.state.tileMarkers.breakthrough.tile, 2);
});

// 16. Cards never make a player finish (except Lucena)
test('16. Cards clamp to finish-1 (never finish)', () => {
  const s = makeState([
    { piece: 'queen', pos: 99, cards: ['enPassant'] },
    { piece: 'pawn', pos: 50 }
  ]);
  const r = R.resolveTurn(s, { card: { cardId: 'enPassant', target: 'p2' }, dice: [2] });
  // En Passant +1 on pos 99 (finish=100) must clamp to 99, NOT finish!
  // Then dice 2 bounces off 100 -> 99.
  assert.strictEqual(r.state.players[0].finished, false);
  assert.strictEqual(r.state.players[0].pos, 99);
});

console.log(`\nALL ${passed} TESTS PASSED`);
