'use strict';
(function (root) {
  // Format: { id, name, rarity, timing, duration, target, icon, desc, ... }
  const CARDS = {
    // ===== CLASSIC (14) =====
    goalposts: {
      id: 'goalposts', name: 'Moving the goalposts', rarity: 'classic',
      timing: 'sebelum', duration: 'instan', target: 'none', icon: '🥅',
      desc: 'Petak finish ikut bergerak seperti pemain.'
    },
    swap: {
      id: 'swap', name: 'Putting you in my shoes', rarity: 'classic',
      timing: 'sebelum', duration: 'instan', target: 'player', icon: '🔀',
      desc: 'Bertukar tempat dengan pemain lain.'
    },
    playLater: {
      id: 'playLater', name: 'Play later', rarity: 'classic',
      timing: 'sebelum', duration: 'instan', target: 'player', icon: '⏭️',
      desc: 'Pemain yang dipilih tidak mendapat giliran untuk 1 kali.'
    },
    extinction: {
      id: 'extinction', name: 'Extinction', rarity: 'classic',
      timing: 'sebelum', duration: 'round', target: 'none', icon: '☄️',
      desc: 'Semua ular menghilang selama satu putaran sebelum pengguna kartu melangkah.'
    },
    noWayUp: {
      id: 'noWayUp', name: 'No way up', rarity: 'classic',
      timing: 'after', duration: 'round', target: 'none', icon: '🚫',
      desc: 'Semua tangga menghilang selama satu putaran setelah pengguna kartu melangkah.'
    },
    snakeNoLadder: {
      id: 'snakeNoLadder', name: 'Snake no ladder', rarity: 'classic',
      timing: 'after', duration: 'round', target: 'none', icon: '🐍',
      desc: 'Semua tangga berubah menjadi ular selama satu putaran setelah pengguna kartu melangkah.'
    },
    justLadder: {
      id: 'justLadder', name: 'Just ladder', rarity: 'classic',
      timing: 'sebelum', duration: 'round', target: 'none', icon: '🪜',
      desc: 'Semua ular berubah menjadi tangga selama satu putaran sebelum pengguna kartu melangkah.'
    },
    nothingness: {
      id: 'nothingness', name: 'Nothingness', rarity: 'classic',
      timing: 'sebelum', duration: 'round', target: 'none', icon: '🕳️',
      desc: 'Semua ular dan tangga menghilang selama satu putaran sebelum pengguna kartu melangkah.'
    },
    hercules: {
      id: 'hercules', name: 'Hercules Sword', rarity: 'classic',
      timing: 'sebelum', duration: 'selamanya', target: 'tile', tileKind: 'snake', icon: '🗡️',
      desc: 'Hapus satu ular selamanya sebelum melangkah.'
    },
    hydras: {
      id: 'hydras', name: 'Hydras', rarity: 'classic',
      timing: 'after', duration: 'selamanya', target: 'none', icon: '🐉',
      desc: 'Tambah satu ular baru selamanya setelah melangkah.'
    },
    seeYouLadder: {
      id: 'seeYouLadder', name: 'See you ladder!', rarity: 'classic',
      timing: 'after', duration: 'selamanya', target: 'tile', tileKind: 'ladder', icon: '👋',
      desc: 'Hapus satu tangga selamanya setelah melangkah.'
    },
    jacob: {
      id: 'jacob', name: "I'm Jacob", rarity: 'classic',
      timing: 'sebelum', duration: 'selamanya', target: 'none', icon: '🧗',
      desc: 'Tambah satu tangga baru selamanya sebelum melangkah.'
    },
    fibonacci: {
      id: 'fibonacci', name: 'Fibonacci', rarity: 'classic',
      timing: 'sebelum', duration: 'round', target: 'none', icon: '🌀',
      desc: 'Hasil dadu menjadi 1, 1, 2, 3, 5, 8 selama satu putaran.'
    },
    wishBack: {
      id: 'wishBack', name: 'Wish I could turn back time', rarity: 'classic',
      timing: 'sebelum', duration: 'round', target: 'none', icon: '⏪',
      desc: 'Hasil dadu membuat pemain mundur selama satu putaran.'
    },

    // ===== COMMON (10) =====
    enPassant: {
      id: 'enPassant', name: 'En Passant', rarity: 'common',
      timing: 'sebelum', duration: 'instan', target: 'player', icon: '⚔️',
      desc: 'Lawan yang dipilih mundur 1 petak, sedangkan pengguna kartu maju 1 petak.'
    },
    gambit: {
      id: 'gambit', name: 'Gambit', rarity: 'common',
      timing: 'sebelum', duration: 'instan', target: 'none', needsDiscard: true, icon: '🎭',
      desc: 'Lawan terdepan mundur 3 petak & buang 1 kartu pengguna secara acak.'
    },
    pin: {
      id: 'pin', name: 'Pin', rarity: 'common',
      timing: 'sebelum', duration: 'round', target: 'player', icon: '📌',
      desc: 'Lawan yang dipilih tidak boleh memakai kartu apa pun pada giliran berikutnya (kecuali Zwischenzug).'
    },
    fork: {
      id: 'fork', name: 'Fork', rarity: 'common',
      timing: 'sebelum', duration: 'instan', target: 'twoPlayers', minTargets: 1, icon: '🔱',
      desc: '2 lawan mundur 2 petak.'
    },
    zugzwang: {
      id: 'zugzwang', name: 'Zugzwang', rarity: 'common',
      timing: 'after', duration: 'round', target: 'none', icon: '⏳',
      desc: 'Selama satu putaran, setiap pemain wajib memakai 1 kartu sebelum melempar dadu.'
    },
    skewer: {
      id: 'skewer', name: 'Skewer', rarity: 'common',
      timing: 'sebelum', duration: 'instan', target: 'player', icon: '🗡️',
      desc: 'Lawan yang dipilih dan berada di depan mundur 2 petak, pemain yang berada tepat di belakang posisi itu maju 2 petak.'
    },
    blunder: {
      id: 'blunder', name: 'Blunder', rarity: 'common',
      timing: 'sebelum', duration: 'selamanya', target: 'none', icon: '🤦',
      desc: 'Lemparan dadu berikutnya pada giliran ini dikurangi 2 (hasil minimal tetap 1).'
    },
    tempo: {
      id: 'tempo', name: 'Tempo', rarity: 'common',
      timing: 'sebelum', duration: 'selamanya', target: 'none', icon: '⚡',
      desc: 'Lemparan dadu berikutnya pada giliran ini ditambah 1.'
    },
    opening: {
      id: 'opening', name: 'Opening', rarity: 'common',
      timing: 'sebelum', duration: 'instan', target: 'none', icon: '📖',
      desc: 'Setiap pemain mengambil 1 kartu, dengan batas 7 kartu di tangan.'
    },
    stalemate: {
      id: 'stalemate', name: 'Stalemate', rarity: 'common',
      timing: 'after', duration: 'round', target: 'none', icon: '🧊',
      desc: 'Semua efek kartu dan penanda petak dibekukan selama satu putaran & kartu baru yang dimainkan tidak berpengaruh.'
    },

    // ===== RARE (7) =====
    castling: {
      id: 'castling', name: 'Castling', rarity: 'rare',
      timing: 'sebelum', duration: 'instan', target: 'twoPlayers', minTargets: 2, icon: '🏰',
      desc: 'Tukar posisi 2 pemain berbeda yang masih bermain, selain pengguna kartu.'
    },
    check: {
      id: 'check', name: 'Check', rarity: 'rare',
      timing: 'sebelum', duration: 'selamanya', target: 'player', icon: '🎯',
      desc: 'Pada lemparan berikutnya, setelah mendarat, pemain yang dipilih mundur sebanyak setengah hasil dadu (dibulatkan ke atas).'
    },
    pawnStorm: {
      id: 'pawnStorm', name: 'Pawn Storm', rarity: 'rare',
      timing: 'sebelum', duration: 'instan', target: 'none', icon: '🌪️',
      desc: 'Pemain yang berada di belakang pengguna maju 1 petak & yang berada di depan pengguna mundur 1 petak.'
    },
    outpost: {
      id: 'outpost', name: 'Outpost', rarity: 'rare',
      timing: 'sebelum', duration: 'selamanya', target: 'tile', tileKind: 'board', icon: '⛺',
      desc: 'Pasang Outpost di sebuah petak. Pemain lain yang mendarat di sana mundur 1 petak (hanya 1 petak untuk tiap pemain).'
    },
    desperado: {
      id: 'desperado', name: 'Desperado', rarity: 'rare',
      timing: 'sebelum', duration: 'selamanya', target: 'none', icon: '🎲',
      desc: 'Hanya berlaku jika berada di posisi terakhir: lemparan berikutnya memakai 2 dadu dan hasilnya dijumlahkan.'
    },
    openFile: {
      id: 'openFile', name: 'Open file', rarity: 'rare',
      timing: 'sebelum', duration: 'selamanya', target: 'tile', tileKind: 'board', icon: '📂',
      desc: 'Tandai sebuah petak: pemain pertama yang mendarat di sana mengambil 1 kartu, lalu penanda menghilang.'
    },
    perpetualCheck: {
      id: 'perpetualCheck', name: 'Perpetual check', rarity: 'rare',
      timing: 'sebelum', duration: 'selamanya', target: 'none', icon: '🔁',
      desc: 'Semua pemain lain mengulang hasil dadu sebelumnya masing-masing pada giliran berikutnya.'
    },

    // ===== LEGENDARY (6) =====
    checkmate: {
      id: 'checkmate', name: 'Checkmate', rarity: 'legendary',
      timing: 'sebelum', duration: 'instan', target: 'none', icon: '👑',
      desc: 'Lawan terdepan yang masih bermain kembali ke petak 0, dan pemain pengguna kartu maju 2 petak.'
    },
    endgame: {
      id: 'endgame', name: 'Endgame', rarity: 'legendary',
      timing: 'sebelum', duration: 'instan', target: 'none', icon: '💥',
      desc: 'Semua kartu di tangan setiap pemain dibuang, namun efek yang sedang aktif tetap berlaku.'
    },
    zwischenzug: {
      id: 'zwischenzug', name: 'Zwischenzug', rarity: 'legendary',
      timing: 'reaction', duration: 'instan', target: 'reaction', icon: '✋',
      desc: 'Reaksi: batalkan 1 kartu yang baru saja dimainkan pemain lain.'
    },
    battery: {
      id: 'battery', name: 'Battery', rarity: 'legendary',
      timing: 'sebelum', duration: 'selamanya', target: 'none', icon: '🔋',
      desc: 'Kartu pada giliran berikutnya yang dipakai memiliki efek angka yang berlipat ganda.'
    },
    lucena: {
      id: 'lucena', name: 'Lucena', rarity: 'legendary',
      timing: 'sebelum', duration: 'round', target: 'player', icon: '🛡️',
      desc: 'Pemain yang dipilih kebal terhadap kartu lawan yang membuat mundur selama 1 putaran. Jika pemain itu finis, pengguna kartu ikut finis tepat di bawah posisi tersebut.'
    },
    breakthrough: {
      id: 'breakthrough', name: 'Breakthrough', rarity: 'legendary',
      timing: 'sebelum', duration: 'selamanya', target: 'tile', tileKind: 'board', icon: '🚀',
      desc: 'Tandai sebuah petak yang nomornya kurang dari (finis - 10). Pemain pertama yang mendarat di sana langsung berpindah ke petak (finis - 10).'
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
