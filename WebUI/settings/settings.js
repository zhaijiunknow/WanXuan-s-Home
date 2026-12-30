/* ============================================================
   settings.js —— 设置页（试验）
   ------------------------------------------------------------
   一杯茶就是一项设置：茶包浸得越深，数值越大，茶色越深。
   同一个数值在画面上有五种表现，改一处五处一起动：
     左边的大数字 · 整屏的液面高度 · 圆窗外的表盘 · 圆窗里的茶包和茶汤 · 右边项名自己的动法

   四页，一页一种茶：
     音乐（紅茶）  主音量 / 音乐 / 音效 / 语音
     文字（煎茶）  文字速度 / 自动间隔 / 文字特效
     视频（麦茶）  全屏 / 垂直同步 / 帧率上限 / 画面亮度
     人设（花茶）  外观 / 显示立绘 / 立绘亮度 / 立绘饱和度

   画面上除了圆窗都是平面的，而且都被液面切成两色（液面以上墨色、以下纸色）：
     · 大数字和表盘在 SVG 里画两遍，纸色那遍用 clipPath 只露出液面以下
     · 右边的文字是 HTML，同样有两层（#side-ink / #side-paper），每帧按液面各裁一半
   右边浸在水里的行会漂（见 updateFloat）。水面平时是平的，数值一变晃几下再平下来（见 poke 和 tick）。

   操作：
     ↑ ↓      选这一页里的哪一项        ← →    调整（按住 Shift 细调）
     Q E / 1-4  换页                    回车   应用并保存
     Esc      取消，退回上次保存的值
     鼠标：点右边的页和项。调数值有三种拖法（见文件末尾「拖动」那一节）：
       拖圆窗里茶包的纸签（上下）· 拖圆窗外的那圈表盘（绕着转）· 拖数字（左右；右边每一行的数值和左边的大数字都行）
     圆窗里滚轮也能调。

   换项、换页时右边文字的进出场（见 floatAway 和 settings.css 里的 ice-drop）：
     换项   旧的项名往上漂出屏幕，新的项名一个字一个字像冰块一样落进来
     换页   项名、选项、这一页的几行整块往上漂出去，新的一行一行落进来
   每落下一块，水面晃一下。

   换页时圆窗里的茶包也换：旧的横着滑出圆窗，换了纸签颜色的新茶包从另一边滑进来
   （Unity 里是 3D 的茶包在动，见 DeskMenu.cs；浏览器预览时是替身图在动，见 swapBag）。

   应用（回车）时：圆窗放大到整个画面，播一段把茶端起来喝一口的动画，然后关掉设置页回主菜单（见 drink）。

   和 C# 的往来（协议在 bridge.js）：
     发  settings.request            要一份当前设置
     收  settings.apply  { ... }     C# 给的当前设置
     发  settings.changed { ... }    喝一口时发出整份设置（和旧设置页同名，WebSettingsChannel 直接认）
     发  settings.dip { page, key, value, dir }   每次调整、换项、换页都发。value 是 0~1；
         dir 只在换页时有：1 往后翻、-1 往前翻。DeskMenu.cs 照它摆 3D 的茶包和茶汤
     发  settings.drink              点了应用，请 Unity 播喝茶的动画
     收  settings.drank              喝完了，可以关掉设置页了
   键名和旧设置页（animus/settings-module.js）一致；下面标了「新」的五项 C# 还不认识，
   目前只存在浏览器的 localStorage 里。

   两种用法：
     · 单独打开 settings/index.html：一载入就是开着的，回车和 Esc 之后也不关（给预览和调样式用）
     · 嵌在桌面主菜单里（desk/index.html 在载入本文件之前设 window.DESK_EMBEDS_SETTINGS = true）：
       平时关着，desk.js 调 DeskSettings.open() 打开；喝一口或放下之后自己关上，并回调 DeskSettings.onClose
   页面骨架在下面的 TEMPLATE 里，两种用法的 HTML 都只需要一个 <div id="settings">。

   评审用的地址参数：?page=1&row=2 直接停在某一项；?v=0.7 把这一项先调到七成。
   ============================================================ */

(function () {
  'use strict';

  var EMBEDDED = !!window.DESK_EMBEDS_SETTINGS;

  /* 本文件所在的目录。替身图的地址要从这里算，不能从页面算 —— 嵌在 desk/ 那一页里时两者不是同一个目录。 */
  var BASE = ((document.currentScript && document.currentScript.src) || '').replace(/settings\.js(\?.*)?$/, '');

  /* 页面骨架。
       #window   圆窗里的替身（只在浏览器预览时显示）：桌面和茶杯、茶包、茶汤，三层叠起来
       #plane    平面那一层：纸、茶的液面、被液面切成两色的大数字和表盘
                 前景画两遍（墨色一遍、纸色一遍），纸色那遍只在液面以下露出来
       .side     右边的文字，同样两层，按液面各裁一半
       #flat     除了圆窗里的替身，所有平面的东西都装在它里面：应用时要把这一整层从圆窗往外"揭开" */
  var TEMPLATE =
    '<div id="window" aria-hidden="true"><img id="win-desk" alt=""><img id="win-bag" alt="">' +
      '<svg id="win-tea" viewBox="0 0 1 1" preserveAspectRatio="none"><polygon></polygon></svg></div>' +
    '<div id="flat"><svg id="plane" viewBox="0 0 1920 1080" aria-hidden="true"><defs>' +
      '<clipPath id="outside-window"><path clip-rule="evenodd" d="M0 0H1920V1080H0Z M960 228A292 292 0 1 0 960 812A292 292 0 1 0 960 228Z"/></clipPath>' +
      '<clipPath id="under-liquid"><path id="liquid-clip"/></clipPath></defs>' +
      '<g clip-path="url(#outside-window)"><rect width="1920" height="1080" fill="#F1E7D0"/>' +
        '<path id="liquid-back" opacity="0.35"/><g id="fg-ink" color="#1B1510" fill="#1B1510"></g><path id="liquid"/>' +
        '<g clip-path="url(#under-liquid)"><g id="leaves" fill="#000" opacity="0.14"></g><g id="fg-paper" color="#F1E7D0" fill="#F1E7D0"></g></g></g>' +
      '<circle id="ring" cx="960" cy="520" r="292" fill="none" stroke="#1B1510" stroke-width="12"/>' +
      '<circle id="dial-hit" cx="960" cy="520" r="336" fill="none" stroke="transparent" stroke-width="76" pointer-events="stroke"/></svg>' +
    '<div id="window-hit"><div id="bag-grip"></div></div><div id="big-hit"></div>' +
    '<div id="page-title">设置</div>' +
    '<div id="side-ink" class="side"></div><div id="side-paper" class="side" aria-hidden="true"></div>' +
    '<div id="hints"><span><kbd>↑ ↓</kbd>选择</span><span><kbd>← →</kbd>调整</span><span><kbd>Q E</kbd>换页</span>' +
      '<button type="button" id="hint-apply"><kbd>回车</kbd>应用</button>' +
      '<button type="button" id="hint-cancel"><kbd>Esc</kbd>取消</button><span id="toast" aria-live="polite"></span></div></div>';

  var host = document.getElementById('settings');
  host.innerHTML = TEMPLATE;
  document.getElementById('win-desk').src = BASE + 'preview/desk.jpg';

  /* 这几个量程和 app.js、animus/settings-module.js 里的是同一份，改要一起改。 */
  var SPEED_SLOW_MS = 120, SPEED_FAST_MS = 8, AUTO_MIN_MS = 200, AUTO_MAX_MS = 3000;
  var BRIGHT_MIN = 0.45, BRIGHT_MAX = 1.55, SAT_MIN = 0, SAT_MAX = 1.6;
  var STORE_KEY = 'wanxuan.settings.v2';

  var DEFAULTS = {
    volume: 1, bgmVolume: 1, seVolume: 1, voiceVolume: 1,
    textSpeed: 34, autoDelay: 900, textFx: 'full',                         // textFx 新
    fullscreen: false, vsync: true, fpsLimit: 60, brightness: 1,           // vsync / fpsLimit / brightness 新
    portraitModel: 'yui-sister', portraitVisible: true, portraitBrightness: 1, portraitSaturation: 1   // portraitModel 新
  };

  /* ---------- 三种设置项 ---------- */

  function clamp01(v) { return Math.max(0, Math.min(1, v)); }

  /** 连续量。lo / hi 是它存盘时的两端（lo 对应茶包完全提起）；big 把存盘值变成大数字。 */
  function range(key, label, shape, lo, hi, big, unit) {
    return {
      key: key, label: label, shape: shape, kind: 'range', unit: unit || '',
      get: function (s) { return clamp01((s[key] - lo) / (hi - lo)); },
      set: function (s, v) { s[key] = Math.round((lo + clamp01(v) * (hi - lo)) * 1000) / 1000; },
      big: function (s) { return big(s[key]); }
    };
  }

  function percent(v) { return String(Math.round(v * 100)); }

  function toggle(key, label, shape) {
    return {
      key: key, label: label, shape: shape, kind: 'toggle', unit: '',
      options: [[false, '关'], [true, '开']],
      index: function (s) { return s[key] ? 1 : 0; },
      get: function (s) { return s[key] ? 1 : 0; },
      set: function (s, v) { s[key] = v >= 0.5; },
      big: function (s) { return s[key] ? '开' : '关'; }
    };
  }

  /** 几选一。options[i] = [存盘值, 右边显示的名字, 大数字]。 */
  function choice(key, label, shape, options, unit) {
    function indexOf(s) {
      for (var i = 0; i < options.length; i++) { if (options[i][0] === s[key]) { return i; } }
      return 0;
    }

    return {
      key: key, label: label, shape: shape, kind: 'choice', unit: unit || '', options: options,
      index: indexOf,
      get: function (s) { return indexOf(s) / (options.length - 1); },
      set: function (s, v) { s[key] = options[Math.round(clamp01(v) * (options.length - 1))][0]; },
      big: function (s) { return options[indexOf(s)][2]; }
    };
  }

  /* cup 是圆窗里茶汤的颜色：[提起时, 浸到底时]。 */
  var PAGES = [
    {
      id: 'sound', label: '音乐', color: '#96472A', cup: [[214, 158, 92], [92, 33, 15]],
      rows: [
        range('volume', '主音量', 'swell', 0, 1, percent),
        range('bgmVolume', '音乐', 'swell', 0, 1, percent),
        range('seVolume', '音效', 'swell', 0, 1, percent),
        range('voiceVolume', '语音', 'swell', 0, 1, percent)
      ]
    },
    {
      id: 'text', label: '文字', color: '#5B6E2C', cup: [[209, 212, 128], [84, 107, 36]],
      rows: [
        range('textSpeed', '文字速度', 'type', SPEED_SLOW_MS, SPEED_FAST_MS, function (ms) { return String(Math.round(1000 / ms)); }, '字 / 秒'),
        range('autoDelay', '自动间隔', 'gap', AUTO_MIN_MS, AUTO_MAX_MS, function (ms) { return (ms / 1000).toFixed(1); }, '秒'),
        choice('textFx', '文字特效', 'fx', [['off', '关', '关'], ['soft', '轻', '轻'], ['full', '全', '全']])
      ]
    },
    {
      id: 'video', label: '视频', color: '#7A5A22', cup: [[204, 184, 115], [77, 43, 18]],
      rows: [
        toggle('fullscreen', '全屏', 'stretch'),
        toggle('vsync', '垂直同步', 'tear'),
        choice('fpsLimit', '帧率上限', 'step', [[30, '30', '30'], [60, '60', '60'], [120, '120', '120']], '帧 / 秒'),
        range('brightness', '画面亮度', 'light', 0.5, 1.5, percent)
      ]
    },
    {
      id: 'portrait', label: '人设', color: '#8A4A62', cup: [[222, 178, 190], [110, 40, 70]],
      rows: [
        /* 三套外观的显示名还没定，先用模型文件夹的名字。 */
        choice('portraitModel', '外观', 'outfit',
          [['yui-sister', 'sister', '1'], ['yui-origin', 'origin', '2'], ['yui-lolita', 'lolita', '3']], '/ 3'),
        toggle('portraitVisible', '显示立绘', 'hollow'),
        range('portraitBrightness', '立绘亮度', 'light', BRIGHT_MIN, BRIGHT_MAX, percent),
        range('portraitSaturation', '立绘饱和度', 'sat', SAT_MIN, SAT_MAX, percent)
      ]
    }
  ];

  /* ---------- 页面上的东西 ---------- */

  var $ = function (id) { return document.getElementById(id); };
  var dom = {
    stage: $('stage'), hints: $('hints'), toast: $('toast'), win: $('window'), bag: $('win-bag'),
    tea: document.querySelector('#win-tea polygon'), ink: $('fg-ink'), paper: $('fg-paper'),
    liquid: $('liquid'), liquidBack: $('liquid-back'), liquidClip: $('liquid-clip'), leaves: $('leaves'),
    winHit: $('window-hit'), grip: $('bag-grip'), dialHit: $('dial-hit'), bigHit: $('big-hit'),
    flat: $('flat'), ring: $('ring')
  };

  /* 右边的文字有两层，结构完全一样。下面凡是画右边的函数都用 eachSide 两层各做一遍。 */
  var SIDE_LEFT = 1340, SIDE_WIDTH = 580, NAME_WIDTH = 480;

  function makeSide(id) {
    var root = $(id);
    root.innerHTML = '<div class="s-tabs" role="tablist"></div>' +
      '<div class="s-body"><div class="s-name-box"><div class="s-name"></div></div>' +
      '<div class="s-chips"></div><div class="s-rows" role="listbox"></div>' +
      '<div class="s-sample"><span class="s-sample-tag">试读</span><p></p></div></div>';

    return {
      root: root, tabs: root.querySelector('.s-tabs'), body: root.querySelector('.s-body'), nameBox: root.querySelector('.s-name-box'),
      nameBody: null,      // 带着这一项的"动法"的那个元素：逐字的是 .s-name 本身，整块的是里面的 .blk（见 buildName）
      name: root.querySelector('.s-name'), chips: root.querySelector('.s-chips'), rows: root.querySelector('.s-rows'),
      sampleBox: root.querySelector('.s-sample'), sample: root.querySelector('.s-sample p'),
      nameTimer: null, sampleTimer: null
    };
  }

  var sides = [makeSide('side-ink'), makeSide('side-paper')];
  function eachSide(fn) { sides.forEach(fn); }

  /* ---------- 状态 ---------- */

  var hostBase = {};                       // C# 给的那份设置，原样留着：发回去时没动过的字段要照旧带上
  var saved = load();
  var draft = copy(saved);
  var pageAt = 0, rowAt = 0;
  var isOpen = false;
  var busy = false;            // 正在播喝茶的动画：这段时间不接受任何操作
  var pageDir = 0;             // 刚换了页的话是往哪边翻的（1 往后、-1 往前），告诉 C# 之后清零
  var bagShift = 0;            // 替身茶包横着偏出去多少（换页的过场里用）
  var bagRaised = false;       // 替身茶包被提到了杯口上方（换页的过场里用）
  var bagSwapping = false, swapTimers = [], drinkTimer = null;
  var sampleDelay = null, toastTimer = null;

  function copy(o) { var r = {}; for (var k in o) { r[k] = o[k]; } return r; }

  function withDefaults(o) {
    var r = copy(DEFAULTS);
    for (var k in o) { if (Object.prototype.hasOwnProperty.call(DEFAULTS, k) && typeof o[k] === typeof DEFAULTS[k]) { r[k] = o[k]; } }
    return r;
  }

  function load() {
    try { return withDefaults(JSON.parse(window.localStorage.getItem(STORE_KEY) || '{}')); }
    catch (error) { return copy(DEFAULTS); }
  }

  function page() { return PAGES[pageAt]; }
  function row() { return page().rows[rowAt]; }
  function value() { return row().get(draft); }

  /* ============================================================
     液面
     ------------------------------------------------------------
     level 是液面在屏幕上的 y。平时 amp = 0，是一条直线；
     poke() 给它一个幅度，tick() 里每帧衰减，晃几下就又平了。
     ============================================================ */

  var LEVEL_EMPTY = 1084, LEVEL_FULL = 92;
  var water = { level: LEVEL_EMPTY, target: LEVEL_EMPTY, speed: 0, amp: 0, time: 0, running: false, last: 0 };
  var bigTexts = [];

  function levelFor(v) { return LEVEL_EMPTY - v * (LEVEL_EMPTY - LEVEL_FULL); }

  /** 液面在横坐标 x 处的高度。 */
  function waveY(x, level, amp, time, shift) {
    if (amp < 0.05) { return level; }
    return level + amp * (0.7 * Math.sin(x * 0.0105 + time * 5.2 + shift) + 0.3 * Math.sin(x * 0.023 - time * 3.4 + shift * 2));
  }

  function wavePath(level, amp, time, shift) {
    if (amp < 0.05) { return 'M0 ' + level.toFixed(1) + 'H1920V1080H0Z'; }

    var d = '';
    for (var x = 0; x <= 1920; x += 24) { d += (x ? 'L' : 'M') + x + ' ' + waveY(x, level, amp, time, shift).toFixed(1); }
    return d + 'L1920 1080L0 1080Z';
  }

  function drawWater() {
    var d = wavePath(water.level, water.amp, water.time, 0);
    dom.liquid.setAttribute('d', d);
    dom.liquidClip.setAttribute('d', d);
    dom.liquidBack.setAttribute('d', wavePath(water.level - water.amp * 1.3, water.amp * 1.2, water.time * 0.8, 2.1));
    dom.leaves.setAttribute('transform', 'translate(0 ' + water.level.toFixed(1) + ')');
    dom.hints.classList.toggle('on-tea', water.level < 1010);

    /* 右边两层文字沿着同一条液面各裁一半。 */
    var edge = [];
    for (var x = 0; x <= SIDE_WIDTH; x += 29) {
      edge.push(x + 'px ' + waveY(SIDE_LEFT + x, water.level, water.amp, water.time, 0).toFixed(1) + 'px');
    }
    var bob = (1 + Math.min(2.2, water.amp / 9)).toFixed(2);

    sides[0].root.style.clipPath = 'polygon(0 0,' + SIDE_WIDTH + 'px 0,' + edge.slice().reverse().join(',') + ')';
    sides[1].root.style.clipPath = 'polygon(' + edge.join(',') + ',' + SIDE_WIDTH + 'px 1080px,0 1080px)';
    eachSide(function (side) { side.root.style.setProperty('--bob', bob); });

    /* 水面晃的时候，左边的大数字也跟着上下浮一点。 */
    var lift = water.amp < 0.05 ? 0 : water.amp * 0.4 * Math.sin(water.time * 4.3);
    for (var i = 0; i < bigTexts.length; i++) { bigTexts[i].setAttribute('transform', 'translate(0 ' + lift.toFixed(1) + ')'); }
  }

  function tick(now) {
    /* 按真实经过的时间算，拆成小步走：帧率低（或标签页在后台被降频）时也不会变慢或算飞。 */
    var left = Math.min(0.5, (now - water.last) / 1000);
    water.last = now;

    while (left > 0) {
      var dt = Math.min(0.012, left);
      left -= dt;
      water.time += dt;

      /* 液面追目标高度：一根带阻尼的弹簧，会稍微冲过头再回来。 */
      water.speed += ((water.target - water.level) * 90 - water.speed * 13) * dt;
      water.level += water.speed * dt;
      water.amp *= Math.exp(-dt / 0.75);
    }

    var settled = water.amp < 0.2 && Math.abs(water.target - water.level) < 0.3 && Math.abs(water.speed) < 2;
    if (settled) { water.amp = 0; water.level = water.target; water.speed = 0; }

    drawWater();

    if (settled) { water.running = false; return; }
    window.requestAnimationFrame(tick);
  }

  /** 让水面晃一下。strength 大概是 0~1。 */
  function poke(strength) {
    /* 取"现有的"和"这一下的"里大的那个，不往上叠：拖动时一秒几十次小改动，叠加的话水面会一直在最大幅度上晃。 */
    water.amp = Math.min(30, Math.max(water.amp, 6 + strength * 50));
    if (water.running) { return; }
    water.running = true;
    water.last = window.performance.now();
    window.requestAnimationFrame(tick);
  }

  function setLevel(v, strength) {
    water.target = levelFor(v);
    updateFloat();
    poke(strength);
  }

  /**
   * 右边哪些东西浸在水里：中线在液面以下的就漂起来。
   * 看的是液面最后要停的高度，不是它晃到一半的高度，免得一行字在晃的时候一会儿漂一会儿不漂。
   */
  function updateFloat() {
    eachSide(function (side) {
      var items = [side.nameBox, side.chips, side.sampleBox].concat(Array.prototype.slice.call(side.rows.children));

      items.forEach(function (el, index) {
        var middle = el.offsetTop + el.offsetHeight / 2;      // .side 的顶就是屏幕的顶，所以这就是屏幕上的 y
        el.style.setProperty('--float-time', (3.4 + (index % 4) * 0.45) + 's');
        el.style.setProperty('--float-from', (-index * 0.83) + 's');
        el.classList.toggle('afloat', el.offsetHeight > 0 && middle > water.target + 10);
      });
    });
  }

  /* ============================================================
     左边和中间：大数字和表盘（在 SVG 里画两遍）
     ============================================================ */

  var DIAL = { cx: 960, cy: 520, r: 336 };

  function dialMarkup(v, stops) {
    var s = '', cx = DIAL.cx, cy = DIAL.cy, R = DIAL.r, i, a;

    for (i = 0; i < 50; i++) {
      a = i / 50 * Math.PI * 2;
      var long = i % 5 === 0, r1 = R - (long ? 16 : 8), r2 = R + (long ? 16 : 8);
      s += '<line x1="' + (cx + r1 * Math.sin(a)).toFixed(1) + '" y1="' + (cy - r1 * Math.cos(a)).toFixed(1) +
           '" x2="' + (cx + r2 * Math.sin(a)).toFixed(1) + '" y2="' + (cy - r2 * Math.cos(a)).toFixed(1) +
           '" stroke="currentColor" stroke-width="' + (long ? 4 : 2) + '"/>';
    }

    /* 开关和几选一：每一档在表盘上有一个空心的落点。 */
    for (i = 0; stops && i < stops; i++) {
      a = Math.min(i / (stops - 1), 0.9999) * Math.PI * 2;
      s += '<circle cx="' + (cx + R * Math.sin(a)).toFixed(1) + '" cy="' + (cy - R * Math.cos(a)).toFixed(1) +
           '" r="13" fill="none" stroke="currentColor" stroke-width="4"/>';
    }

    var t = Math.min(v, 0.9999) * Math.PI * 2;
    var ex = cx + R * Math.sin(t), ey = cy - R * Math.cos(t);

    if (v > 0.002) {
      s += '<path d="M' + cx + ' ' + (cy - R) + 'A' + R + ' ' + R + ' 0 ' + (v > 0.5 ? 1 : 0) + ' 1 ' + ex.toFixed(1) + ' ' + ey.toFixed(1) +
           '" fill="none" stroke="currentColor" stroke-width="22"/>';
    }

    return s + '<circle cx="' + ex.toFixed(1) + '" cy="' + ey.toFixed(1) + '" r="20" stroke="none"/>';
  }

  function drawPlane() {
    var r = row(), big = r.big(draft), cjk = /[^\x00-\x7f]/.test(big);
    var stops = r.kind === 'range' ? 0 : r.options.length;

    var markup = '<text class="big' + (cjk ? ' big-cjk' : '') + '" x="28" y="760" font-size="700">' + big + '</text>' + dialMarkup(value(), stops);
    dom.ink.innerHTML = markup;
    dom.paper.innerHTML = markup;

    /* 大数字缩到左边这一栏放得下（宽 490，不碰表盘）。 */
    bigTexts = document.querySelectorAll('#plane .big');
    for (var i = 0; i < bigTexts.length; i++) {
      bigTexts[i].setAttribute('font-size', 700);
      var size = Math.min(cjk ? 500 : 760, 700 * 490 / Math.max(1, bigTexts[i].getComputedTextLength()));
      bigTexts[i].setAttribute('font-size', size.toFixed(0));
      bigTexts[i].setAttribute('y', (520 + (cjk ? 0.36 : 0.39) * size).toFixed(0));
    }
  }

  /* ---------- 圆窗里的替身（浏览器预览用）和纸签的抓手 ---------- */

  var WINDOW_PX = 584;                 // 圆窗所在的正方形的边长
  var BAG_TRAVEL_M = 0.057;            // 茶包从提起到浸没走多远（DeskMenu.cs 的 BagLifted.y - BagSunk.y）
  var BAG_SWAP_CLEARANCE_M = 0.012;    // 换页时茶包横移的高度比"完全提起"再高多少（DeskMenu.cs 的 BagSwapClearance）
  var TAG_ABOVE_BAG_M = 0.072;         // 纸签的中心比袋底高多少（build-props.mjs 的 teabagHang）

  /** 茶包走完整个行程，在画面上是多少像素（按 1920x1080 的设计尺寸）。 */
  function bagTravel() {
    var p = window.SETTINGS_PREVIEW;
    return p ? (p.bagTo[1] - p.bagFrom[1]) * WINDOW_PX : 100;
  }

  function drawWindow() {
    var p = window.SETTINGS_PREVIEW, v = value(), cup = page().cup;
    if (!p) { return; }

    var dx = (p.bagTo[0] - p.bagFrom[0]) * v * WINDOW_PX, dy = (p.bagTo[1] - p.bagFrom[1]) * v * WINDOW_PX;

    /* 换页的过场里茶包被提到杯口上方（bagRaised），不按数值摆；纸签的抓手仍然按数值算。 */
    var bagY = bagRaised ? -bagTravel() * BAG_SWAP_CLEARANCE_M / BAG_TRAVEL_M : dy;
    dom.bag.style.transform = 'translate(' + ((bagRaised ? 0 : dx) + bagShift).toFixed(1) + 'px,' + bagY.toFixed(1) + 'px)';

    /* 纸签上的抓手跟着茶包走（3D 的茶包在 Unity 里，网页看不见它，只能按同一套数算出纸签在哪）。 */
    var tagX = p.bagFrom[0] * WINDOW_PX + dx;
    var tagY = p.bagFrom[1] * WINDOW_PX + dy - bagTravel() * TAG_ABOVE_BAG_M / BAG_TRAVEL_M;
    dom.grip.style.transform = 'translate(' + (tagX - 50).toFixed(1) + 'px,' + (tagY - 46).toFixed(1) + 'px)';

    if (bagSwapping) { return; }       // 旧茶包还没滑出去，茶色先不换

    var c = [0, 1, 2].map(function (i) { return Math.round(cup[0][i] + (cup[1][i] - cup[0][i]) * v); });
    dom.tea.setAttribute('fill', 'rgb(' + c.join(',') + ')');
  }

  /**
   * 换页时替身茶包的过场，和 DeskMenu.cs 的 SwapBag 是同一个动作：
   *   提出杯口 → 横着滑出圆窗 → 换成新一页的图，从另一边滑到杯口上方 → 落到这一项的深度
   * 先提起来再横移，是因为茶包平时浸在杯子里，直接横着走会从杯壁穿过去。
   * dir = 1 往后翻（旧的往左出、新的从右进），-1 反过来。
   */
  function swapBag(dir) {
    function later(ms, fn) { swapTimers.push(window.setTimeout(fn, ms)); }

    stopBagSwap();
    bagSwapping = true;        // 茶色先不换，等旧茶包出去了再换
    bagRaised = true;
    drawWindow();

    later(230, function () { bagShift = -dir * 380; drawWindow(); });

    later(460, function () {
      dom.bag.src = BASE + 'preview/bag_' + pageAt + '.png';
      dom.bag.style.transition = 'none';
      bagShift = dir * 380;
      drawWindow();
      void dom.bag.offsetWidth;          // 让"瞬间挪到另一边"先生效，再恢复过渡滑回来
      dom.bag.style.transition = '';
      bagShift = 0;
      bagSwapping = false;
      drawWindow();
    });

    later(730, function () { bagRaised = false; drawWindow(); });
  }

  function stopBagSwap() {
    swapTimers.forEach(function (timer) { window.clearTimeout(timer); });
    swapTimers = [];
    bagSwapping = false;
    bagRaised = false;
    bagShift = 0;
  }

  /* ============================================================
     项名：每一项的名字自己会动，动法就是这一项的意思
     ------------------------------------------------------------
     buildName 在换项时重建，shapeName 在数值变化时只改参数。样式在 settings.css。
       swell   音量类      越响字越大，一个字接一个字地跳；调到 0 就不跳了
       type    文字速度    项名按这个速度一遍遍打出来
       gap     自动间隔    四个字轮流亮，换字的间隔就是设置的间隔
       fx      文字特效    项名自己在颤、在抖，强度跟着设置走；关了就不动
       stretch 全屏        关 = 缩在小窗框里，开 = 撑满一行
       tear    垂直同步    关 = 上下两半错开并且乱跳，开 = 对齐不动
       step    帧率上限    来回滑，帧率低就一格一格跳
       light   亮度        越暗越淡，一道暗影扫过去
       sat     饱和度      每个字一种颜色，值越低越灰
       hollow  显示立绘    开 = 实心、在动，关 = 只剩轮廓、不动
       outfit  外观        三套各一种字样
     ============================================================ */

  /** 有几块"冰"：逐字动的项名一个字一块，整块动的（打字、撕裂、滑动）只有一块。 */
  function nameCubes(r) {
    return (r.shape === 'type' || r.shape === 'tear' || r.shape === 'step') ? 1 : r.label.length;
  }

  /**
   * 重建项名。dropDelay 是第一块冰开始落的时刻（毫秒），后面每块晚 80ms。
   * 每个字（或整块）外面套一层 .ice：落进来的动画做在这层壳上，字自己的动法做在里面，两边互不干扰。
   */
  function buildName(side, dropDelay) {
    var r = row(), host = side.name, perChar = nameCubes(r) > 1 || r.label.length === 1;

    window.clearTimeout(side.nameTimer);
    host.removeAttribute('style');
    host.removeAttribute('data-look');
    host.className = 's-name' + (perChar ? ' shape-' + r.shape : '');
    host.textContent = '';
    host.style.fontSize = (r.label.length >= 5 ? 76 : r.label.length === 4 ? 96 : 112) + 'px';

    function cube(index) {
      var shell = document.createElement('span');
      shell.className = 'ice';
      shell.style.setProperty('--drop', (dropDelay + index * 80) + 'ms');
      host.appendChild(shell);
      return shell;
    }

    if (perChar) {
      r.label.split('').forEach(function (ch, index) {
        var span = document.createElement('span');
        span.className = 'ch';
        span.style.setProperty('--i', index);

        if (r.shape === 'fx') {
          FxText.set(span, (index < 2 ? '{颤|' : '{抖|') + ch + '}');
          span.firstChild.style.animationDelay = (-index * 0.37) + 's';     // 各个字错开，别同进同退
        } else {
          span.textContent = ch;
        }

        cube(index).appendChild(span);
      });
      side.nameBody = host;
    } else {
      var block = document.createElement('span');
      block.className = 'blk shape-' + r.shape;
      if (r.shape !== 'type') { block.textContent = r.label; }
      if (r.shape === 'tear') { block.setAttribute('data-text', r.label); }
      cube(0).appendChild(block);
      side.nameBody = block;
    }

    shapeName(side);
  }

  function shapeName(side) {
    var r = row(), v = value(), body = side.nameBody, host = side.name, spans = host.querySelectorAll('.ch'), n = r.label.length, i;

    switch (r.shape) {
      case 'swell':
        host.style.setProperty('--beat', (v * 0.1).toFixed(3));
        for (i = 0; i < spans.length; i++) {
          spans[i].style.fontSize = (0.56 + v * (0.34 + 0.7 * i / Math.max(1, n - 1))).toFixed(3) + 'em';
        }
        break;

      case 'gap':
        var wait = draft.autoDelay / 1000;
        for (i = 0; i < spans.length; i++) {
          spans[i].style.animation = 'name-turn ' + (wait * n).toFixed(2) + 's steps(1) ' + (wait * i).toFixed(2) + 's infinite';
        }
        break;

      case 'light':
        host.style.opacity = (0.2 + 0.8 * v).toFixed(2);
        break;

      case 'sat':
        host.style.setProperty('--sat', v.toFixed(3));
        break;

      case 'hollow':
      case 'tear':
        body.classList.toggle('is-off', v < 0.5);
        break;

      case 'stretch':
        var size = parseFloat(host.style.fontSize);
        host.classList.toggle('is-off', v < 0.5);
        host.style.letterSpacing = v >= 0.5 ? ((NAME_WIDTH - n * size) / Math.max(1, n - 1)).toFixed(1) + 'px' : '';
        break;

      case 'step':
        var fps = draft[r.key];
        body.style.animation = 'name-slide 1.5s ' + (fps >= 120 ? 'linear' : 'steps(' + (fps >= 60 ? 14 : 6) + ')') + ' infinite alternate';
        break;

      case 'outfit':
        host.setAttribute('data-look', r.index(draft));
        break;

      case 'type':
        typeName(side);
        break;

      /* fx：不用在这里做什么，强度是全局的（FxText.level），项名里的字自己会跟着变。 */
    }
  }

  /** 文字速度：项名按当前速度打出来，停一下，再来一遍。 */
  function typeName(side) {
    var label = row().label, target = side.nameBody, at = 0, speed = draft.textSpeed;

    window.clearTimeout(side.nameTimer);

    (function step() {
      if (row().shape !== 'type' || side.nameBody !== target) { return; }

      target.textContent = label.slice(0, at);
      var caret = document.createElement('span');
      caret.className = 'type-caret';
      target.appendChild(caret);

      if (at >= label.length) { at = 0; side.nameTimer = window.setTimeout(step, 1100); return; }
      at++;
      side.nameTimer = window.setTimeout(step, Math.max(30, speed * 2.2));
    })();
  }

  /* ---------- 文字页的「试读」：用当前的速度和特效强度把一句台词打一遍 ---------- */

  var SAMPLE = '我回来了。回来了，{蓝+颤|进不去。}……{红+抖|是你锁的。}';

  function playSample() {
    window.clearTimeout(sampleDelay);

    eachSide(function (side) {
      window.clearTimeout(side.sampleTimer);
      if (page().id !== 'text') { return; }

      var typer = FxText.typer(side.sample, SAMPLE), at = 0;

      (function step() {
        typer.reveal(++at);
        if (at < typer.length) { side.sampleTimer = window.setTimeout(step, draft.textSpeed * (typer.slowAt(at) ? 4 : 1)); }
      })();
    });
  }

  /* ============================================================
     右边的文字
     ============================================================ */

  function valueText(r) {
    if (r.kind === 'range') { return r.big(draft); }
    return r.options[r.index(draft)][1];
  }

  function button(text, on, click) {
    var el = document.createElement('button');
    el.type = 'button';
    el.textContent = text;
    el.className = on ? 'on' : '';
    el.addEventListener('click', click);
    return el;
  }

  function renderTabs(side) {
    side.tabs.textContent = '';
    PAGES.forEach(function (p, index) {
      side.tabs.appendChild(button(p.label, index === pageAt, function () { goPage(index); }));
    });
  }

  /* ---------- 进出场：往上漂走，像冰块一样落进来 ---------- */

  var dropTimers = [];

  function clearDrops() {
    dropTimers.forEach(function (timer) { window.clearTimeout(timer); });
    dropTimers = [];
  }

  /** 冰块落到水里的那一刻，水面晃一下。delay 是它开始落的时刻。 */
  function splash(delay) {
    dropTimers.push(window.setTimeout(function () { if (isOpen) { poke(0.05); } }, delay + 340));
  }

  /** 让 el 往上漂出屏幕。漂走的是它的一个替身，el 自己马上就可以换上新内容。 */
  function floatAway(side, el) {
    if (!el.offsetHeight) { return; }

    /* 位置按它在屏幕上实际的样子量（换算回设计尺寸），不用 offsetTop：
       正在水里漂的那一行带着 transform，它里面的元素的 offsetTop 是相对那一行算的，不是相对整栏。 */
    var box = el.getBoundingClientRect(), base = side.root.getBoundingClientRect(), scale = stageScale();
    var top = (box.top - base.top) / scale;

    var ghost = el.cloneNode(true);
    ghost.classList.add('s-ghost');
    ghost.style.left = ((box.left - base.left) / scale) + 'px';
    ghost.style.top = top + 'px';
    ghost.style.width = el.offsetWidth + 'px';
    ghost.style.setProperty('--away', (-(top + box.height / scale + 80)) + 'px');
    side.root.appendChild(ghost);

    window.setTimeout(function () { if (ghost.parentNode) { ghost.parentNode.removeChild(ghost); } }, 520);
  }

  /** 让一整行（或选项那一排、试读那一块）像一块冰一样落进来。 */
  function drop(side, el, delay) {
    el.style.setProperty('--drop', delay + 'ms');
    el.classList.remove('ice-block');
    void el.offsetWidth;                 // 让浏览器认一次"没有这个类"，下面再加上动画才会重新开始
    el.classList.add('ice-block');

    el.addEventListener('animationend', function done(event) {
      if (event.target !== el || event.animationName !== 'ice-drop') { return; }
      el.classList.remove('ice-block');      // 落定之后把位置让给"漂在水里"的那个动画
      el.removeEventListener('animationend', done);
    });

    if (side === sides[0]) { splash(delay); }
  }

  /** 换页时重建这一页的几行。换项、改数值都只刷新（refreshRows），不重建，否则正在漂的行会跳一下。 */
  function renderRows(side, dropDelay) {
    side.rows.textContent = '';

    page().rows.forEach(function (r, index) {
      var el = document.createElement('div');
      var label = document.createElement('span');
      var val = document.createElement('span');

      el.className = 's-row';
      el.setAttribute('role', 'option');
      label.className = 'lb';
      FxText.set(label, r.label);
      val.className = 'vl';

      el.appendChild(label);
      el.appendChild(val);
      el.addEventListener('click', function () { goRow(index); });
      dragValue(val, function (from, dx) { return from.v + dx / 320; }, function () { goRow(index); });
      side.rows.appendChild(el);
      drop(side, el, dropDelay + index * 90);
    });

    refreshRows(side);
  }

  function refreshRows(side) {
    page().rows.forEach(function (r, index) {
      var el = side.rows.children[index];
      el.classList.toggle('on', index === rowAt);
      el.querySelector('.vl').textContent = valueText(r);
    });
  }

  function renderChips(side) {
    var r = row();
    side.chips.textContent = '';

    if (r.kind !== 'range') {
      r.options.forEach(function (option, index) {
        side.chips.appendChild(button(option[1], r.index(draft) === index, function () {
          setValue(index / (r.options.length - 1));
        }));
      });
    }

    if (r.unit) {
      var unit = document.createElement('span');
      unit.className = 'unit';
      unit.textContent = r.unit;
      side.chips.appendChild(unit);
    }
  }

  /**
   * 这一项画一遍：项名、选项、数字、表盘、圆窗、液面。
   * how = 'row'   换项：旧的项名往上漂走，新的项名逐字落进来
   *       'page'  换页（由 showPage 调过来）：整块已经漂走了，这里只管让新的项名落进来
   */
  function showRow(strength, how) {
    var base = how === 'page' ? 240 : 170;

    if (how !== 'page') { clearDrops(); }

    eachSide(function (side) {
      if (how === 'row') { floatAway(side, side.name); }
      refreshRows(side);
      renderChips(side);
      buildName(side, base);
    });

    for (var i = 0; i < nameCubes(row()); i++) { splash(base + i * 80); }

    drawPlane();
    drawWindow();
    setLevel(value(), strength);
    sendDip();
  }

  /** 告诉 C# 现在是哪一页的茶、茶包该浸多深（3D 的茶包和茶汤照这个摆）。 */
  function sendDip() {
    if (!isOpen) { return; }
    VNBridge.send('settings.dip', { page: page().id, key: row().key, value: value(), dir: pageDir });
    pageDir = 0;
  }

  /**
   * 这一页画一遍。
   * how = 'page'  换页：项名、选项、几行整块往上漂走，新的一块一块落进来
   *       'open'  刚打开：没有旧内容要送走，直接落进来
   */
  function showPage(strength, how) {
    var afterName = 240 + nameCubes(row()) * 80;

    clearDrops();
    document.documentElement.style.setProperty('--tea', page().color);
    if (how === 'page' && pageDir) { swapBag(pageDir); }
    else { dom.bag.src = BASE + 'preview/bag_' + pageAt + '.png'; }

    eachSide(function (side) {
      if (how === 'page') { floatAway(side, side.body); }

      side.root.setAttribute('data-page', page().id);
      renderTabs(side);
      drop(side, side.chips, afterName);
      renderRows(side, afterName + 70);
      drop(side, side.sampleBox, afterName + 70 + page().rows.length * 90);
    });

    showRow(strength, 'page');
    playSample();
  }

  function goPage(index) {
    var dir = index >= pageAt ? 1 : -1;          // 在绕回去之前算：从最后一页按"下一页"也算往后翻
    index = (index + PAGES.length) % PAGES.length;
    if (index === pageAt || busy) { return; }
    pageDir = dir;
    pageAt = index;
    rowAt = 0;
    showPage(0.5, 'page');
  }

  function goRow(index) {
    var count = page().rows.length;
    index = (index + count) % count;
    if (index === rowAt) { return; }
    rowAt = index;
    showRow(0.25, 'row');
  }

  /* ---------- 改数值 ---------- */

  function setValue(v) {
    var r = row(), before = value();

    r.set(draft, v);
    var after = value();
    if (after === before) { return; }

    if (r.key === 'textFx') { FxText.level(draft.textFx); }

    eachSide(function (side) {
      refreshRows(side);
      renderChips(side);
      shapeName(side);
    });

    drawPlane();
    drawWindow();
    setLevel(after, Math.abs(after - before));

    if (r.key === 'textSpeed' || r.key === 'textFx') {
      window.clearTimeout(sampleDelay);
      sampleDelay = window.setTimeout(playSample, 260);
    }

    sendDip();
  }

  function nudge(direction, fine) {
    var r = row();
    if (r.kind === 'range') { setValue(value() + direction * (fine ? 0.01 : 0.05)); return; }
    setValue(value() + direction / (r.options.length - 1));
  }

  function toast(text) {
    dom.toast.textContent = text;
    dom.toast.classList.add('show');
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(function () { dom.toast.classList.remove('show'); }, 1500);
  }

  /** 应用：保存，然后喝一口。 */
  function apply() {
    if (busy) { return; }

    saved = copy(draft);
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(saved)); } catch (error) { /* 存不了就只在这一次有效 */ }

    var out = copy(hostBase);
    for (var k in saved) { out[k] = saved[k]; }
    VNBridge.send('settings.changed', out);

    drink();
  }

  /* ---------- 喝一口：圆窗放大到全屏，喝茶，再收场 ---------- */

  var IRIS_CLOSED = 292, IRIS_OPEN = 1180;      // 圆窗平时的半径；放大到盖住整个画面要多大

  function setIris(radius) {
    dom.flat.style.setProperty('--iris', radius.toFixed(1) + 'px');
    dom.ring.setAttribute('r', radius.toFixed(1));
    dom.win.style.transform = radius > IRIS_CLOSED ? 'scale(' + (radius / IRIS_CLOSED).toFixed(3) + ')' : '';
  }

  function animateIris(from, to, ms, done) {
    var start = window.performance.now();

    (function frame(now) {
      var t = Math.min(1, (now - start) / ms);
      var eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      setIris(from + (to - from) * eased);
      if (t < 1) { window.requestAnimationFrame(frame); } else if (done) { done(); }
    })(start);
  }

  /**
   * 圆窗放大到整个画面 → 喝茶 → 收场。
   * 喝茶的动画在 Unity 里（DeskMenu.cs 的 Drink），播完它会回一条 settings.drank。
   * 浏览器预览没有 Unity：让替身图比划一下，到时间自己收场。
   */
  function drink() {
    busy = true;
    clearDrops();

    dom.flat.classList.add('iris');
    animateIris(IRIS_CLOSED, IRIS_OPEN, 520);
    VNBridge.send('settings.drink', {});

    if (!VNBridge.hasHost()) { dom.win.classList.add('sipping'); }

    /* 有 Unity 时等它说喝完；这个定时器只是兜底，免得消息丢了页面卡在全屏的画面上。 */
    window.clearTimeout(drinkTimer);
    drinkTimer = window.setTimeout(finishDrink, VNBridge.hasHost() ? 6000 : 2700);
  }

  function finishDrink() {
    if (!busy) { return; }

    window.clearTimeout(drinkTimer);
    dom.win.classList.remove('sipping');

    if (EMBEDDED) {
      /* 嵌在主菜单里：就这样关掉（整层淡出），圆窗等看不见了再悄悄收回原样。 */
      close('applied');
      window.setTimeout(resetIris, 320);
      return;
    }

    /* 单独打开：圆窗收回去，茶再满上。 */
    animateIris(IRIS_OPEN, IRIS_CLOSED, 460, function () {
      resetIris();
      setLevel(value(), 0.4);
      toast('已保存。');
    });
  }

  function resetIris() {
    setIris(IRIS_CLOSED);
    dom.flat.classList.remove('iris');
    busy = false;
  }

  /** 取消：退回上次保存的值。 */
  function cancel() {
    if (busy) { return; }

    draft = copy(saved);
    FxText.level(draft.textFx);

    if (EMBEDDED) { close('cancelled'); return; }

    showPage(0.5, 'page');
    toast('已取消。');
  }

  /* ---------- 打开 / 关上 ---------- */

  /** 打开：从上次保存的值开始，茶从杯底涨上来；平面界面从四周合拢到圆窗。 */
  function open() {
    window.clearTimeout(drinkTimer);
    resetIris();
    isOpen = true;
    pageDir = 0;
    draft = copy(saved);
    host.classList.remove('closed');

    water.level = LEVEL_EMPTY;
    water.speed = 0;
    showPage(0.4, 'open');

    /* 过渡：平面界面从画面四周合拢到圆窗（和应用时的"揭开"正好反过来），
       Unity 那边同时把镜头从主菜单的机位推到茶杯跟前（DeskMenu.cs 的 BlendCameraToWindow）。合拢完之前不接受操作。 */
    busy = true;
    dom.flat.classList.add('iris');
    setIris(IRIS_OPEN);
    animateIris(IRIS_OPEN, IRIS_CLOSED, 560, resetIris);
  }

  function close(reason) {
    if (!isOpen) { return; }

    isOpen = false;
    host.classList.add('closed');
    window.clearTimeout(sampleDelay);
    stopBagSwap();
    clearDrops();
    eachSide(function (side) { window.clearTimeout(side.nameTimer); window.clearTimeout(side.sampleTimer); });

    if (api.onClose) { api.onClose(reason); }
  }

  var api = { saved: function () { return copy(saved); }, open: open, close: close, isOpen: function () { return isOpen; }, onClose: null };
  window.DeskSettings = api;

  /* ---------- 输入 ---------- */

  document.addEventListener('keydown', function (event) {
    var key = event.key;

    if (!isOpen || busy) { return; }

    if (key === 'ArrowUp') { goRow(rowAt - 1); }
    else if (key === 'ArrowDown') { goRow(rowAt + 1); }
    else if (key === 'ArrowLeft') { nudge(-1, event.shiftKey); }
    else if (key === 'ArrowRight') { nudge(1, event.shiftKey); }
    else if (key === 'q' || key === 'Q') { goPage(pageAt - 1); }
    else if (key === 'e' || key === 'E') { goPage(pageAt + 1); }
    else if (key === 'Tab') { goPage(pageAt + (event.shiftKey ? -1 : 1)); }
    else if (key >= '1' && key <= String(PAGES.length)) { goPage(+key - 1); }
    else if (key === 'Enter') { apply(); }
    else if (key === 'Escape') { cancel(); }
    else { return; }

    event.preventDefault();
  });

  $('hint-apply').addEventListener('click', apply);
  $('hint-cancel').addEventListener('click', cancel);

  /* ============================================================
     拖动：调数值的三种拖法
     ------------------------------------------------------------
       纸签   圆窗里茶包的纸签，上下拖。纸签跟着光标走，拖多远茶包就走多远
       表盘   圆窗外那一圈，绕着圆心转。点在哪儿，数值就先跳到哪儿
       数字   右边每一行的数值、左边的大数字，左右拖，拖 320 像素走完整个量程
     开关和几选一的项拖到哪儿都会落到最近的一档。拖动时数值按 1% 取整。
     ============================================================ */

  function stageScale() { return dom.stage.getBoundingClientRect().height / 1080; }

  /** 光标在 1920x1080 的设计画面里的位置。 */
  function stagePoint(event) {
    var rect = dom.stage.getBoundingClientRect(), scale = rect.height / 1080;
    return { x: (event.clientX - rect.left) / scale, y: (event.clientY - rect.top) / scale };
  }

  /**
   * 让 el 可以拖着调数值。
   * toValue(from, dx, dy, event) 返回拖到现在数值该是多少：from.v 是按下时的值，dx / dy 是拖出去多远（设计画面的像素）。
   * before(event) 在按下时先跑（比如先切到这一行、或者先跳到点的位置），它的返回值放在 from.note 里。
   */
  function dragValue(el, toValue, before) {
    var from = null;

    el.addEventListener('pointerdown', function (event) {
      if (!isOpen || busy || event.button > 0) { return; }

      var note = before ? before(event) : null;
      from = { x: event.clientX, y: event.clientY, v: value(), scale: stageScale(), note: note };
      /* 抓住指针：拖出这个元素的范围之后，移动和松开的事件仍然发给它。抓不住（个别环境不支持）也不影响在元素范围内拖。 */
      try { el.setPointerCapture(event.pointerId); } catch (error) { /* 见上 */ }
      document.body.classList.add('dragging-value');
      event.preventDefault();
    });

    el.addEventListener('pointermove', function (event) {
      if (!from) { return; }
      var v = toValue(from, (event.clientX - from.x) / from.scale, (event.clientY - from.y) / from.scale, event);
      setValue(Math.round(clamp01(v) * 100) / 100);
    });

    function end() {
      from = null;
      document.body.classList.remove('dragging-value');
    }

    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
  }

  /* 纸签：上下拖。 */
  dragValue(dom.grip, function (from, dx, dy) { return from.v + dy / bagTravel(); });

  /* 大数字：左右拖（右边每一行的数值在 renderRows 里各自挂上）。 */
  dragValue(dom.bigHit, function (from, dx) { return from.v + dx / 320; });

  /* 表盘：从正上方起顺时针一圈是 0 到 1。 */
  function turnAt(event) {
    var p = stagePoint(event);
    var turn = Math.atan2(p.x - DIAL.cx, DIAL.cy - p.y) / (Math.PI * 2);
    return turn < 0 ? turn + 1 : turn;
  }

  dragValue(dom.dialHit, function (from, dx, dy, event) {
    /* 按转过的角度累加，而不是直接取角度：否则在正上方（0 和 1 接头的地方）来回一点点，数值会从头跳到尾。 */
    var turn = turnAt(event), moved = turn - from.note.turn;
    if (moved > 0.5) { moved -= 1; }
    if (moved < -0.5) { moved += 1; }

    from.note.turn = turn;
    from.note.value = clamp01(from.note.value + moved);
    return from.note.value;
  }, function (event) {
    var turn = turnAt(event), now = value();
    /* 点在接头附近时，往离现在的值近的那一头靠。 */
    var start = (turn < 0.06 && now > 0.5) ? 1 : (turn > 0.94 && now < 0.5) ? 0 : turn;
    setValue(Math.round(start * 100) / 100);
    return { turn: turn, value: start };
  });

  dom.winHit.addEventListener('wheel', function (event) {
    if (!isOpen) { return; }
    nudge(event.deltaY > 0 ? 1 : -1, event.shiftKey);
    event.preventDefault();
  }, { passive: false });

  /* ---------- 和 C# 的往来 ---------- */

  VNBridge.subscribe(function (type, payload) {
    if (type === 'settings.drank') { finishDrink(); return; }
    if (type !== 'settings.apply') { return; }

    hostBase = copy(payload.settings || payload);
    var merged = copy(saved);
    for (var k in hostBase) { merged[k] = hostBase[k]; }

    var next = withDefaults(merged);
    var changed = JSON.stringify(next) !== JSON.stringify(draft);

    saved = next;
    FxText.level(saved.textFx);

    /* 开着、而且发来的和眼前的不一样时才重画。C# 每次确认保存都会回这一条，
       内容和刚保存的一模一样 —— 那种不用动，否则刚点完「应用」整页文字又会重新落一遍。 */
    if (isOpen && changed) { draft = copy(saved); showPage(0.3, 'page'); }
  });

  /* ---------- 启动 ---------- */

  dom.leaves.innerHTML = [[150, 150, 20], [520, 290, -35], [1180, 140, 60], [1300, 420, -12], [330, 470, 45], [760, 640, -50], [1240, 700, 15]]
    .map(function (l) { return '<path transform="translate(' + l[0] + ' ' + l[1] + ') rotate(' + l[2] + ')" d="M0 0Q42 -30 96 0Q42 30 0 0Z"/>'; }).join('');

  document.body.classList.add(VNBridge.hasHost() ? 'hosted' : 'no-host');

  if (window.SETTINGS_PREVIEW) {
    dom.tea.setAttribute('points', window.SETTINGS_PREVIEW.tea.map(function (p) { return p.join(','); }).join(' '));
  }

  var query = new URLSearchParams(window.location.search);
  pageAt = Math.max(0, Math.min(PAGES.length - 1, +query.get('page') || 0));
  rowAt = Math.max(0, Math.min(page().rows.length - 1, +query.get('row') || 0));

  function fit() { VNStage.fit(dom.stage); }
  window.addEventListener('resize', fit);
  fit();

  FxText.level(draft.textFx);

  /* 字体晚到的话大数字的宽度会变，重新量一次。 */
  if (document.fonts && document.fonts.ready) { document.fonts.ready.then(function () { if (isOpen) { drawPlane(); } }); }

  VNBridge.send('settings.request', {});

  if (EMBEDDED) {
    host.classList.add('closed');      // 等 desk.js 来开；ready 也由那一页发
    return;
  }

  open();
  if (query.get('v') !== null) { setValue(+query.get('v')); }      // 评审用：?v=0.7 把这一项先调到七成

  window.requestAnimationFrame(function () {
    window.requestAnimationFrame(function () { VNBridge.send('ready', { mode: 'settings' }); });
  });
})();
