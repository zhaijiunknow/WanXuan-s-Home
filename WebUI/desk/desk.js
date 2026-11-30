/* ============================================================
   desk.js —— 桌面主菜单
   ------------------------------------------------------------
   桌上的东西就是菜单项：
     铅笔         拿起来 / 放下
     账簿右页     拿着笔点它 = 从头开始          （空白页）
     账簿左页     拿着笔点它 = 接着上次的存档    （记过的那一页；没有存档时点了没用）
     茶杯         打开设置
     橡皮         离开游戏，要连点两次

   谁做什么：
     Unity（DeskMenu.cs）   看光标指着哪件东西、点了哪件，发给这一页；照这一页说的把东西抬起来、
                            打开圆窗相机、挪茶包
     这一页                 记着"手里有没有笔"，决定点下去该干什么，显示一行说明
     WebSceneFlow.cs        收到 menu.start / menu.continue / menu.quit 后换场景或退出（和旧主菜单一样）

   和 C# 的往来（协议在 bridge.js）：
     收  desk.hover { item }      光标指着什么；item 为空 = 什么都没指着
     收  desk.click { item }      item 是 cup / pencil / eraser / ledgerLeft / ledgerRight
     收  menu.show  { hasSave }   有没有存档
     发  desk.mode  { mode, held }   mode = desk / settings / leaving；held = 手里拿着什么（pencil 或空）
     发  menu.start / menu.continue / menu.quit
     发  ready { mode: 'desk' }
   设置页自己的消息见 settings/settings.js。

   在浏览器里直接打开（没有 Unity）：桌面是一张导出的图，物件的位置是几块看不见的热区，
   指上去、点下去的效果和上面一样；「开始」会打开游戏页。
   ============================================================ */

(function () {
  'use strict';

  /* 盖上那层纸色要多久，之后才真的换场景。和 desk.css 里 #desk-veil 的 400ms 对齐。 */
  var LEAVE_MS = 460;

  var stage = document.getElementById('stage');
  var label = document.getElementById('desk-label');
  var veil = document.getElementById('desk-veil');
  var hosted = VNBridge.hasHost();

  var mode = 'desk';          // desk / settings / leaving
  var held = '';              // 手里拿着什么
  var hover = '';             // 光标指着什么
  var hasSave = false;
  var quitArmed = false;      // 橡皮已经点过一次了

  /* ---------- 那一行说明 ---------- */

  function describe() {
    switch (hover) {
      case 'cup': return '茶杯 —— 设置';
      case 'pencil': return held ? '把笔放下' : '铅笔 —— 拿起来';
      case 'eraser': return quitArmed ? '{红|再点一次，离开}' : '橡皮 —— 离开';
      case 'ledgerRight': return held ? '空白页 —— 从第一天开始' : '账簿 —— 先拿起笔';
      case 'ledgerLeft':
        if (!held) { return '账簿 —— 先拿起笔'; }
        return hasSave ? '记过的一页 —— 接着上次' : '{灰|这一页还没有记录}';
      default: return held ? '在账簿上落笔。右边是空白页。' : '';
    }
  }

  function refresh() {
    var text = mode === 'desk' ? describe() : '';
    if (text) { FxText.set(label, text); }       // 没字的时候留着上一句，让它跟着淡出去
    label.classList.toggle('show', !!text);
  }

  function sendMode() {
    VNBridge.send('desk.mode', { mode: mode, held: held });
  }

  /* ---------- 指着、点下去 ---------- */

  function setHover(item) {
    if (item === hover) { return; }
    hover = item;
    quitArmed = false;        // 光标挪开过，"再点一次"就不算数了
    refresh();
  }

  function click(item) {
    if (mode !== 'desk') { return; }
    hover = item;

    if (item === 'pencil') {
      held = held ? '' : 'pencil';
      sendMode();
    } else if (item === 'cup') {
      openSettings();
      return;
    } else if (item === 'eraser') {
      if (quitArmed) { VNBridge.send('menu.quit', {}); if (!hosted) { quitArmed = false; } }
      else { quitArmed = true; }
    } else if (item === 'ledgerRight' && held) {
      leave('menu.start');
      return;
    } else if (item === 'ledgerLeft' && held && hasSave) {
      leave('menu.continue');
      return;
    }

    refresh();
  }

  function openSettings() {
    mode = 'settings';
    held = '';
    sendMode();
    document.body.classList.add('in-settings');
    refresh();
    DeskSettings.open();
  }

  DeskSettings.onClose = function () {
    mode = 'desk';
    hover = '';
    sendMode();
    document.body.classList.remove('in-settings');
    refresh();
  };

  function leave(message) {
    mode = 'leaving';
    sendMode();
    refresh();
    veil.classList.add('covered');

    window.setTimeout(function () {
      if (hosted) { VNBridge.send(message, {}); }
      else { window.location.href = '../index.html'; }      // 浏览器预览：直接打开游戏页
    }, LEAVE_MS);
  }

  /* ---------- 键盘：Esc 把笔放下 ---------- */

  document.addEventListener('keydown', function (event) {
    if (mode === 'desk' && event.key === 'Escape' && held) {
      held = '';
      sendMode();
      refresh();
    }
  });

  /* ---------- 和 C# 的往来 ---------- */

  VNBridge.subscribe(function (type, payload) {
    if (type === 'desk.hover') { setHover((payload && payload.item) || ''); }
    else if (type === 'desk.click') { click((payload && payload.item) || ''); }
    else if (type === 'menu.show') { hasSave = !!(payload && payload.hasSave); refresh(); }
  });

  /* ---------- 浏览器预览：替身图 + 热区 ---------- */

  if (!hosted) {
    var preview = window.SETTINGS_PREVIEW;
    var spots = document.getElementById('desk-spots');

    document.getElementById('desk-standin').src = '../settings/preview/desk_wide.jpg';
    hasSave = /[?&]save=1/.test(window.location.search);       // ?save=1 假装有存档

    Object.keys((preview && preview.desk) || {}).forEach(function (item) {
      var rect = preview.desk[item];
      var spot = document.createElement('i');

      spot.style.left = (rect[0] * 100) + '%';
      spot.style.top = (rect[1] * 100) + '%';
      spot.style.width = (rect[2] * 100) + '%';
      spot.style.height = (rect[3] * 100) + '%';

      spot.addEventListener('mouseenter', function () { setHover(item); });
      spot.addEventListener('mouseleave', function () { setHover(''); });
      spot.addEventListener('click', function () { click(item); });
      spots.appendChild(spot);
    });
  }

  /* ---------- 启动 ---------- */

  function fit() { VNStage.fit(stage); }
  window.addEventListener('resize', fit);
  fit();
  sendMode();

  /* 等第一帧真的画出来再说 ready（Unity 那边收到才把开场的遮挡撤掉）。 */
  window.requestAnimationFrame(function () {
    window.requestAnimationFrame(function () { VNBridge.send('ready', { mode: 'desk' }); });
  });
})();
