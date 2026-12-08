'use strict';
(function (root) {
  const PIECES = {
    pawn: {
      id: 'pawn',
      name: 'Pion',
      passiveName: 'March Forward',
      desc: 'Jika berada paling belakang saat giliran, maju +1 petak.',
      svg: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="8.5" r="4.2"/><path d="M12.5 13.5h7l-1.5 6.5h2.5l1.5 4.5H10l1.5-4.5H14z"/><rect x="8.5" y="25.5" width="15" height="3" rx="1.2"/></svg>'
    },
    knight: {
      id: 'knight',
      name: 'Kuda',
      passiveName: 'Nimble Leap',
      desc: 'Jika berada paling belakang saat giliran dan terkena ular, hanya mundur 1 petak.',
      svg: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M10 25.5h13l-1-3.5c-2.5-1-3.5-3.2-2.5-6.2.8-2.4 2.8-3.8 2.8-6.3 0-3-2.5-5.2-6-5.5l-1.2-1.8-1.5 2.1c-2.8.8-5.1 3-6.1 5.7l2.5 1.7 3-1.2-.8 2.7c-2.5 1.8-3.7 4.4-3.7 7.8l1.5 1z"/><rect x="8.5" y="25.5" width="15" height="3" rx="1.2"/></svg>'
    },
    bishop: {
      id: 'bishop',
      name: 'Gajah',
      passiveName: 'Diagonal Drift',
      desc: 'Maju +1 petak jika naik tangga & mundur -1 petak setelah turun jika terkena ular.',
      svg: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="4.5" r="2"/><path d="M16 7c-3.5 2.3-5 5.6-4.2 8.8l3.7-3.7 1.4 1.4-4 4c.4.8 1 1.5 1.7 2H11l-1.2 4h12.4L21 19.5h-3.6c1.9-1.5 3.1-3.8 3.1-6.5 0-2.5-1.5-4.4-4.5-6z"/><rect x="8.5" y="25.5" width="15" height="3" rx="1.2"/></svg>'
    },
    rook: {
      id: 'rook',
      name: 'Benteng',
      passiveName: 'Heavy Blockade',
      desc: 'Setiap pemain yang dilewati saat maju bergeser mundur 1 langkah.',
      svg: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M9.5 5.5h3v3h2v-3h3v3h2v-3h3v5.5l-2 2v8l1.8 3.5H9.7L11.5 21v-8l-2-2z"/><rect x="8.5" y="25.5" width="15" height="3" rx="1.2"/></svg>'
    },
    queen: {
      id: 'queen',
      name: 'Ratu',
      passiveName: 'Royal Surge',
      desc: 'Setiap mendapat angka 6 dari dadu, bergerak +2 petak sesuai arah pergerakan.',
      svg: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="6.5" cy="9" r="1.8"/><circle cx="11.5" cy="6.5" r="1.8"/><circle cx="16" cy="5.5" r="1.8"/><circle cx="20.5" cy="6.5" r="1.8"/><circle cx="25.5" cy="9" r="1.8"/><path d="M7.2 11l4.3 6.5 1-8.8 3.5 7.5 3.5-7.5 1 8.8 4.3-6.5-2.3 13.5H9.5z"/><rect x="8.5" y="25.5" width="15" height="3" rx="1.2"/></svg>'
    },
    king: {
      id: 'king',
      name: 'Raja',
      passiveName: 'Steadfast',
      desc: 'Pergerakan mundur yang disebabkan oleh kartu pengubah arah hanya menggeser -1 petak.',
      svg: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M14.8 3.5h2.4v2.3h2.3v2.4h-2.3v2.3h-2.4V8.2h-2.3V5.8h2.3z"/><path d="M9.5 13c0-1.8 1.6-3.2 3.4-3 1.4.2 2.4 1.1 3.1 2.2.7-1.1 1.7-2 3.1-2.2 1.8-.2 3.4 1.2 3.4 3 0 2.7-1.7 5.5-3.2 8.5l1.4 3H11.3l1.4-3C11.2 18.5 9.5 15.7 9.5 13z"/><rect x="8.5" y="25.5" width="15" height="3" rx="1.2"/></svg>'
    }
  };

  const PIECE_IDS = Object.keys(PIECES);

  const api = { PIECES, PIECE_IDS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else {
    root.PIECES = PIECES;
    root.PIECE_IDS = PIECE_IDS;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
