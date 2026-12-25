'use strict';
const Sound = (() => {
  const names = ['dice','hop','snake','ladder','card','turn','passive','finish','win','click'];
  const sfx = Object.fromEntries(names.map(n => [n, new Audio(`audio/${n}.mp3`)]));
  const bgm = new Audio('audio/bgm.mp3');
  bgm.loop = true;
  bgm.volume = 0.25;
  let muted = false;
  try { muted = localStorage.getItem('muted') === '1'; } catch (e) {}

  function play(name, volume = 0.7) {
    if (muted || !sfx[name]) return;
    const a = sfx[name].cloneNode();   // agar suara bisa bertumpuk
    a.volume = volume;
    a.play().catch(() => {});
  }
  function startBgm() { if (!muted) bgm.play().catch(() => {}); }
  function toggle() {
    muted = !muted;
    try { localStorage.setItem('muted', muted ? '1' : '0'); } catch (e) {}
    muted ? bgm.pause() : startBgm();
    return muted;
  }
  function onEvent(type, pl) {
    if (type === 'ROLL') play('dice');
    if (type === 'JUMP') play(pl.kind === 'ladder' ? 'ladder' : 'snake');
    if (type === 'CARD') play('card');
    if (type === 'PASSIVE') play('passive');
    if (type === 'TURN' && pl.playerId === Net.myId) play('turn');
    if (type === 'FINISH') play('finish');
    if (type === 'GAME_OVER') play('win');
  }

  // browser baru mengizinkan musik setelah ada interaksi
  document.addEventListener('pointerdown', startBgm, { once: true });
  document.addEventListener('keydown', startBgm, { once: true });
  const label = () => {
    document.querySelectorAll('[data-mute], #btnMute').forEach(b => {
      b.textContent = muted ? '🔇 Suara' : '🔊 Suara';
    });
  };
  label();
  document.addEventListener('click', e => {
    if (e.target.closest('[data-mute], #btnMute')) { toggle(); label(); }
    else {
      if (!muted && bgm.paused) startBgm();
      if (e.target.closest('button')) play('click', 0.4);
    }
  });

  return { play, onEvent };
})();
