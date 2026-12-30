/* 短音随打字机过字触发，不排定时器。Unity 走 AudioSource，本地 file 试玩直接听同一份 WAV。 */
window.MiaoSound = (function () {
  'use strict';
  var wet = false, quiet = true, knock = 0;
  var loop, fade, gain = 0, active = new Set();

  var track = '', level = 0, decks = [], crossfade;

  function musicVolume() {
    var options = DeskSettings.saved();
    return Math.max(0, Math.min(1, options.volume * options.bgmVolume));
  }
  function playMusic(deck) {
    deck.audio.play().catch(function () {}); // 首次交互时再试
  }
  // 文件试玩和 Unity 都只保留两路；同曲压低音量时不动播放进度。
  function previewMusic(reset) {
    clearInterval(crossfade);
    if (reset) {
      decks.forEach(function (d) { d.audio.pause(); });
      decks = [];
    }
    var next = decks.find(function (d) { return d.name === track; });
    if (track && !next) {
      if (decks.length === 2) {
        decks.sort(function (a,b) { return a.gain-b.gain; });
        decks.shift().audio.pause();
      }
      next = { name:track, gain:0, audio:new Audio('../Assets/Resources/MiaoMusic/' + track + '.ogg') };
      decks.push(next);
      next.audio.loop = true;
      next.audio.volume = 0;
      playMusic(next);
    }
    if (!decks.length) return;
    crossfade = setInterval(function () {
      var moving = false, volume = musicVolume();
      decks = decks.filter(function (d) {
        var target = d === next ? level : 0;
        var delta = .03 / (!track || (d === next && d.gain > target) ? .85 : 2.2);
        d.gain += Math.max(-delta, Math.min(delta, target - d.gain));
        d.audio.volume = d.gain * volume;
        if (d.gain !== target) moving = true;
        if (!d.gain && !target) { d.audio.pause(); return false; }
        return true;
      });
      if (!moving) clearInterval(crossfade);
    }, 30);
  }
  function volume() {
    var options = DeskSettings.saved();
    return Math.max(0, Math.min(1, options.volume * options.seVolume));
  }
  function audio(name) {
    return new Audio('../Assets/Resources/MiaoSfx/' + name + '.wav');
  }
  function previewRain() {
    if (wet && !loop) {
      loop = audio('rain');
      loop.loop = true;
      loop.volume = 0;
    }
    if (!loop) return;
    if (wet && loop.paused) loop.play().catch(function () {});
    clearInterval(fade);
    fade = setInterval(function () {
      gain = wet ? Math.min(1, gain + .025) : Math.max(0, gain - .025);
      loop.volume = gain * volume();
      if (!gain) loop.pause();
      if (gain === Number(wet)) clearInterval(fade);
    }, 30);
  }
  // 直接从雨夜预览时浏览器可能要等第一次交互才能播放。
  function unlock() {
    if (loop && wet && loop.paused) previewRain();
    decks.forEach(function (d) { if (d.name === track && d.audio.paused) playMusic(d); });
  }
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);

  function emit(state, name, reset) {
    if (state.webDriven) {
      VNBridge.send('story.sound', { name:name, rain:wet, music:track, musicGain:level, reset:!!reset, fast:state.fast });
      return;
    }
    if (location.protocol !== 'file:' || VNBridge.hasHost()) return;
    if (reset) {
      active.forEach(function (a) { a.pause(); });
      active.clear();
      if (loop) { clearInterval(fade); loop.pause(); gain = loop.volume = 0; }
    }
    if (!name) { previewRain(); previewMusic(reset); return; }
    if (!volume()) return;
    var a = audio(name);
    active.add(a);
    a.volume = volume();
    a.onended = function () { active.delete(a); };
    a.play().catch(a.onended);
  }
  function enter(state, step, resume) {
    quiet = state.story.storyId !== 'miao' || !!state.restoring || state.fast;
    knock = 0;
    var audible = state.story.storyId === 'miao' && !state.fast;
    var rain = audible && step.weather === 'rain';
    var music = audible && step.music || '';
    var target = music ? (step.musicGain || 1) : 0;
    if (rain !== wet || music !== track || level !== target || state.restoring || resume) {
      track = music;
      level = target;
      wet = rain;
      emit(state, '', state.restoring);
    }
  }
  function tick(state, ch) {
    if (quiet || state.fast || state.overlay || state.inSettings) return;
    var step = state.currentStep;
    if (step.effect === 'knock' && ch === '咚') emit(state, 'knock' + (knock++ % 3));
    if (step.sounds) {
      step.sounds.forEach(function (cue) {
        if (state.typedLength === cue.at) emit(state, cue.name);
      });
    }
  }
  function reset(state) {
    quiet = true;
    wet = false;
    track = '';
    level = 0;
    emit(state, '', true);
  }
  function refresh() {
    decks.forEach(function (d) { d.audio.volume = d.gain * musicVolume(); });
    if (loop) loop.volume = gain * volume();
    active.forEach(function (a) { a.volume = volume(); });
  }
  return { enter:enter, tick:tick, reset:reset, refresh:refresh };
})();
