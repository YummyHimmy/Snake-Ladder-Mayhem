'use strict';
(function (root) {
  // Format: { id, name, rarity, timing, duration, target, icon, desc, ... }
  const CARDS = {
    // ===== CLASSIC (14) =====
    goalposts: {
      id: 'goalposts', name: 'Moving the goalposts', rarity: 'classic',
      timing: 'before', duration: 'instant', target: 'none', icon: '🥅',
      desc: 'The finish tile moves like a player.'
    },
    swap: {
      id: 'swap', name: 'Putting you in my shoes', rarity: 'classic',
      timing: 'before', duration: 'instant', target: 'player', icon: '🔀',
      desc: 'Swap places with another player.'
    },
    playLater: {
      id: 'playLater', name: 'Play later', rarity: 'classic',
      timing: 'before', duration: 'instant', target: 'player', icon: '⏭️',
      desc: 'Chosen player skips their next turn.'
    },
    extinction: {
      id: 'extinction', name: 'Extinction', rarity: 'classic',
      timing: 'before', duration: 'round', target: 'none', icon: '☄️',
      desc: 'All snakes vanish for one round, including your move.'
    },
    noWayUp: {
      id: 'noWayUp', name: 'No way up', rarity: 'classic',
      timing: 'after', duration: 'round', target: 'none', icon: '🚫',
      desc: 'All ladders vanish for one round, after your move.'
    },
    snakeNoLadder: {
      id: 'snakeNoLadder', name: 'Snake no ladder', rarity: 'classic',
      timing: 'after', duration: 'round', target: 'none', icon: '🐍',
      desc: 'Ladders turn into snakes for one round, after your move.'
    },
    justLadder: {
      id: 'justLadder', name: 'Just ladder', rarity: 'classic',
      timing: 'before', duration: 'round', target: 'none', icon: '🪜',
      desc: 'Snakes turn into ladders for one round, including your move.'
    },
    nothingness: {
      id: 'nothingness', name: 'Nothingness', rarity: 'classic',
      timing: 'before', duration: 'round', target: 'none', icon: '🕳️',
      desc: 'Every snake and ladder vanishes for one round, including your move.'
    },
    hercules: {
      id: 'hercules', name: 'Hercules Sword', rarity: 'classic',
      timing: 'before', duration: 'persistent', target: 'tile', tileKind: 'snake', icon: '🗡️',
      desc: 'Permanently remove one snake before you move.'
    },
    hydras: {
      id: 'hydras', name: 'Hydras', rarity: 'classic',
      timing: 'after', duration: 'persistent', target: 'none', icon: '🐉',
      desc: 'Permanently add a new snake after you move.'
    },
    seeYouLadder: {
      id: 'seeYouLadder', name: 'See you ladder!', rarity: 'classic',
      timing: 'after', duration: 'persistent', target: 'tile', tileKind: 'ladder', icon: '👋',
      desc: 'Permanently remove one ladder after you move.'
    },
    jacob: {
      id: 'jacob', name: "I'm Jacob", rarity: 'classic',
      timing: 'before', duration: 'persistent', target: 'none', icon: '🧗',
      desc: 'Permanently add a new ladder before you move.'
    },
    fibonacci: {
      id: 'fibonacci', name: 'Fibonacci', rarity: 'classic',
      timing: 'before', duration: 'round', target: 'none', icon: '🌀',
      desc: 'The die shows 1, 1, 2, 3, 5, 8 for one round.'
    },
    wishBack: {
      id: 'wishBack', name: 'Wish I could turn back time', rarity: 'classic',
      timing: 'before', duration: 'round', target: 'none', icon: '⏪',
      desc: 'Die results move players backward for one round.'
    },

    // ===== COMMON (10) =====
    enPassant: {
      id: 'enPassant', name: 'En Passant', rarity: 'common',
      timing: 'before', duration: 'instant', target: 'player', icon: '⚔️',
      desc: 'Target active opponent moves back 1 tile; you move forward 1 tile.'
    },
    gambit: {
      id: 'gambit', name: 'Gambit', rarity: 'common',
      timing: 'before', duration: 'instant', target: 'none', needsDiscard: true, icon: '🎭',
      desc: 'Discard 1 other card; the leading active opponent moves back 3 tiles.'
    },
    pin: {
      id: 'pin', name: 'Pin', rarity: 'common',
      timing: 'before', duration: 'round', target: 'player', icon: '📌',
      desc: 'Target opponent cannot play any cards on their next turn (except Zwischenzug).'
    },
    fork: {
      id: 'fork', name: 'Fork', rarity: 'common',
      timing: 'before', duration: 'instant', target: 'twoPlayers', minTargets: 1, icon: '🔱',
      desc: 'Up to 2 active opponents move back 2 tiles.'
    },
    zugzwang: {
      id: 'zugzwang', name: 'Zugzwang', rarity: 'common',
      timing: 'after', duration: 'round', target: 'none', icon: '⏳',
      desc: 'For one round, every player must play 1 valid card before rolling.'
    },
    skewer: {
      id: 'skewer', name: 'Skewer', rarity: 'common',
      timing: 'before', duration: 'instant', target: 'player', icon: '🗡️',
      desc: 'Target ahead of you moves back 2; active player(s) directly below them advance 2.'
    },
    blunder: {
      id: 'blunder', name: 'Blunder', rarity: 'common',
      timing: 'before', duration: 'persistent', target: 'none', icon: '🤦',
      desc: 'Your next roll this turn is reduced by 2 (minimum 1).'
    },
    tempo: {
      id: 'tempo', name: 'Tempo', rarity: 'common',
      timing: 'before', duration: 'persistent', target: 'none', icon: '⚡',
      desc: 'Your next roll this turn gets +1 (can exceed 6).'
    },
    opening: {
      id: 'opening', name: 'Opening', rarity: 'common',
      timing: 'before', duration: 'instant', target: 'none', icon: '📖',
      desc: 'Every player (including finished) draws 1 card (up to hand cap 7).'
    },
    stalemate: {
      id: 'stalemate', name: 'Stalemate', rarity: 'common',
      timing: 'after', duration: 'round', target: 'none', icon: '🧊',
      desc: 'Freeze all card effects and tile markers for one round; new cards fizzle.'
    },

    // ===== RARE (7) =====
    castling: {
      id: 'castling', name: 'Castling', rarity: 'rare',
      timing: 'before', duration: 'instant', target: 'twoPlayers', minTargets: 2, icon: '🏰',
      desc: 'Swap positions of 2 different active players other than yourself.'
    },
    check: {
      id: 'check', name: 'Check', rarity: 'rare',
      timing: 'before', duration: 'persistent', target: 'player', icon: '🎯',
      desc: "On target's next roll, after landing, they move back ceil(roll/2) tiles."
    },
    pawnStorm: {
      id: 'pawnStorm', name: 'Pawn Storm', rarity: 'rare',
      timing: 'before', duration: 'instant', target: 'none', icon: '🌪️',
      desc: 'Active players behind you advance 1; active players ahead of you move back 1.'
    },
    outpost: {
      id: 'outpost', name: 'Outpost', rarity: 'rare',
      timing: 'before', duration: 'persistent', target: 'tile', tileKind: 'board', icon: '⛺',
      desc: 'Place an Outpost on a tile. Other players landing there move back 1 (1 per player).'
    },
    desperado: {
      id: 'desperado', name: 'Desperado', rarity: 'rare',
      timing: 'before', duration: 'persistent', target: 'none', icon: '🎲',
      desc: 'Only if in last place: roll 2 dice on your next roll and sum them.'
    },
    openFile: {
      id: 'openFile', name: 'Open file', rarity: 'rare',
      timing: 'before', duration: 'persistent', target: 'tile', tileKind: 'board', icon: '📂',
      desc: 'Mark a tile: the first player to land there draws 1 card, then marker vanishes.'
    },
    perpetualCheck: {
      id: 'perpetualCheck', name: 'Perpetual check', rarity: 'rare',
      timing: 'before', duration: 'persistent', target: 'none', icon: '🔁',
      desc: 'All other players repeat their own previous die result on their next turn.'
    },

    // ===== LEGENDARY (6) =====
    checkmate: {
      id: 'checkmate', name: 'Checkmate', rarity: 'legendary',
      timing: 'before', duration: 'instant', target: 'none', icon: '👑',
      desc: 'Leading active opponent returns to tile 0 and you advance 2 tiles.'
    },
    endgame: {
      id: 'endgame', name: 'Endgame', rarity: 'legendary',
      timing: 'before', duration: 'instant', target: 'none', icon: '💥',
      desc: 'Every card in every player’s hand is burned. Active effects remain.'
    },
    zwischenzug: {
      id: 'zwischenzug', name: 'Zwischenzug', rarity: 'legendary',
      timing: 'reaction', duration: 'instant', target: 'reaction', icon: '✋',
      desc: 'Reaction: cancel 1 card just played by another player.'
    },
    battery: {
      id: 'battery', name: 'Battery', rarity: 'legendary',
      timing: 'before', duration: 'persistent', target: 'none', icon: '🔋',
      desc: 'The next card you play (future turn) has its numeric effects doubled (2×).'
    },
    lucena: {
      id: 'lucena', name: 'Lucena', rarity: 'legendary',
      timing: 'before', duration: 'round', target: 'player', icon: '🛡️',
      desc: 'Target is immune to opponent card pushbacks for 1 round. If they finish, you finish right below them.'
    },
    breakthrough: {
      id: 'breakthrough', name: 'Breakthrough', rarity: 'legendary',
      timing: 'before', duration: 'persistent', target: 'tile', tileKind: 'board', icon: '🚀',
      desc: 'Mark a tile < finish-10. First player to land there teleports to finish-10.'
    }
  };

  const CARD_IDS = Object.keys(CARDS);
  const CLASSIC_CARD_IDS = CARD_IDS.filter(id => CARDS[id].rarity === 'classic');
  const CARDS_BY_RARITY = {
    classic: CLASSIC_CARD_IDS,
    common: CARD_IDS.filter(id => CARDS[id].rarity === 'common'),
    rare: CARD_IDS.filter(id => CARDS[id].rarity === 'rare'),
    legendary: CARD_IDS.filter(id => CARDS[id].rarity === 'legendary')
  };

  const RARITY_WEIGHTS = [
    { rarity: 'classic', weight: 35 },
    { rarity: 'common', weight: 35 },
    { rarity: 'rare', weight: 20 },
    { rarity: 'legendary', weight: 10 }
  ];

  function drawWeightedCard(rng = n => Math.floor(Math.random() * n)) {
    const r = rng(100);
    let acc = 0, chosen = 'classic';
    for (const w of RARITY_WEIGHTS) {
      acc += w.weight;
      if (r < acc) { chosen = w.rarity; break; }
    }
    const pool = CARDS_BY_RARITY[chosen];
    return pool[rng(pool.length)];
  }

  const api = { CARDS, CARD_IDS, CLASSIC_CARD_IDS, CARDS_BY_RARITY, RARITY_WEIGHTS, drawWeightedCard };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.CARDS = CARDS;
    root.CARD_IDS = CARD_IDS;
    root.CLASSIC_CARD_IDS = CLASSIC_CARD_IDS;
    root.CARDS_BY_RARITY = CARDS_BY_RARITY;
    root.drawWeightedCard = drawWeightedCard;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
