/* 喵宇宙的光、天气与纸上动作。每步重建瞬时状态，不用延迟回调跨步改画面。 */
window.MiaoStage = (function () {
  'use strict';
  var light = document.getElementById('miao-light');
  var rift = light.querySelector('.rift');
  var card = document.getElementById('ending-card');
  var strip = document.getElementById('dialogue-text');
  var motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  var still = false, skipCue = false, tap;
  var notes = {
    A: '另：这是我们的约定。', B: '本侵略者满血归来！',
    C: '', D: '什么什么，征服哒？'
  };

  // 固定种子的位置，翻页不重排。中间的脸、下方的纸条都留空。
  function particles(selector, count) {
    var layer = light.querySelector(selector);
    for (var i = 0; i < count; i++) {
      var dot = document.createElement('i');
      var x = (i * 47 % 101) / 101;
      var y = (i * 73 % 97) / 97;
      if (selector === '.rain') {
        dot.style.left = (x * 29 + (i % 2 ? 76 : 0)) + '%';
        dot.style.height = (22 + y * 100) + 'px';
        dot.style.animationDuration = (1.15 + x * 1.6) + 's';
        dot.style.animationDelay = (-y * 4) + 's';
      } else {
        dot.style.setProperty('--dx', ((x - .5) * 1100) + 'px');
        dot.style.setProperty('--dy', ((y - .6) * 740) + 'px');
        dot.style.animationDelay = (x * .38) + 's';
      }
      layer.appendChild(dot);
    }
  }
  particles('.rain', 66);
  particles('.chips', 32);

  function squeeze(progress) {
    if (!still) rift.style.transform = 'scaleX(' + (1 - .31 * Math.min(1, progress)) + ')';
  }
  function enter(step, fast, enabled, restoring) {
    if (tap) { tap.cancel(); tap = null; }
    // 读档略过闪光与出场，不冻结正在下的雨或限时选择。
    still = fast || motion.matches;
    skipCue = still || restoring || !enabled;
    light.classList.toggle('restored', !!restoring);
    light.classList.toggle('peeking', step.shot === 'peek');
    light.classList.toggle('instant', !!still);
    // 只在第一次进入这段光效时起动画，否则读档后翻到下一句反而会重演。
    var nextLight = enabled ? step.light || '' : '';
    if (skipCue || nextLight !== light.dataset.light) {
      light.classList.toggle('forming', !skipCue && nextLight === 'star');
    }
    if (skipCue || !!step.rift !== light.classList.contains('torn')) {
      light.classList.toggle('splitting', !skipCue && !!step.rift);
    }
    light.dataset.light = nextLight;
    light.dataset.effect = !skipCue ? step.effect || '' : '';
    light.classList.toggle('wet', step.weather === 'rain');
    light.classList.toggle('torn', !!step.rift);
    light.classList.toggle('last-choice', step.id === 'N4-2' && enabled);
    rift.style.transform = '';
    strip.classList.toggle('static-ink', !!(fast || restoring));
    strip.classList.toggle('on-impact', !skipCue && step.effect === 'impact');
    var key = enabled && step.endingKey;
    card.dataset.end = key || '';
    if (key) {
      card.querySelector('.report-no').textContent = '终篇  /  ' + key;
      card.querySelector('.report-note').textContent = notes[key] || '';
    }
  }
  function knock() {
    if (skipCue || !strip.animate) return;
    if (tap) tap.cancel();
    tap = strip.animate([{transform:'translateY(4px)'}, {transform:'translateY(-6px)'},
      {transform:'translateY(0)'}], {duration:135, easing:'ease-out'});
  }
  return {enter:enter, knock:knock, squeeze:squeeze, reduced:function () { return motion.matches; }};
})();
