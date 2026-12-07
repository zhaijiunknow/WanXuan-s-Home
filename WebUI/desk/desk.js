/* ============================================================
   desk.js —— 桌面主菜单
   ------------------------------------------------------------
   桌上的东西就是菜单项。每件是干什么的写在它上方，标题写在笔记本封面上（都是 Unity 里的 3D 文字）：
     铅笔         拿起来 / 放下
     笔记本       平时合着。拿着笔把光标移到它上面，它一页一页翻开（翻页是 DeskMenu.cs 做的）：
                    右页   点它 = 从第一天开始
                    左页   点它 = 接着上次的存档（没有存档时点了没用）
     茶杯         打开设置
     橡皮         离开游戏，要连点两次
   这一页只管右下角那张便签：光看物件上的字不够的时候，把提示写在上面贴出来。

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
   笔记本翻开在这里只是换一张图（没有一页页翻的动画，那个只在 Unity 里）。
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
  var afterChange = null;     // 浏览器预览用：状态变了之后要跟着换桌面的替身图

  /* ---------- 便签上的提示 ---------- */

  /** 物件上方已经写了它是干什么的，这里只补那些字说不清的情况。没什么可补的就不显示。 */
  function describe() {
    switch (hover) {
      case 'eraser': return quitArmed ? '{红|再点一次，离开}' : '';
      case 'ledgerRight': return held ? '' : '先拿起笔';
      case 'ledgerLeft': return held ? '{灰|还没有记录。游戏里点「存档」会记在这一页}' : '先拿起笔';
      case 'pageOlder': return '更早的记录';
      case 'pageNewer': return '翻回来';
      case 'save0': case 'save1': return '接着这里读';
      case 'cup': case 'pencil': return '';
      default: return held ? '把笔移到笔记本上。点空白处放下。' : '';
    }
  }

  function refresh() {
    var text = mode === 'desk' ? describe() : '';
    if (text) { FxText.set(label, text); }       // 没字的时候留着上一句，让它跟着淡出去
    label.classList.toggle('show', !!text);
    if (afterChange) { afterChange(); }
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
    } else if ((item === 'save0' || item === 'save1') && held) {
      /* 读哪个存档由 DeskMenu.cs 在发这条消息之前交给 StorySaveStore 了，这里和新游戏一样只管换场景。 */
      leave('menu.start');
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

    var standin = document.getElementById('desk-standin');
    var bookOpen = false;
    var leaveTimer = null;

    hasSave = /[?&]save=1/.test(window.location.search);       // ?save=1 假装有存档

    /* 拿着笔、光标在笔记本上：换成翻开的那张图。和 DeskMenu.cs 的 UpdateBook 是同一个条件。 */
    var showBook = function () {
      bookOpen = mode === 'leaving' ? bookOpen : (mode === 'desk' && held === 'pencil' && hover.indexOf('ledger') === 0);
      standin.src = '../settings/preview/' + (bookOpen ? 'desk_wide_open.jpg' : 'desk_wide.jpg');      // 浏览器里没有存档可看
    };

    afterChange = showBook;
    showBook();

    Object.keys((preview && preview.desk) || {}).forEach(function (item) {
      var rect = preview.desk[item];
      var spot = document.createElement('i');

      spot.style.left = (rect[0] * 100) + '%';
      spot.style.top = (rect[1] * 100) + '%';
      spot.style.width = (rect[2] * 100) + '%';
      spot.style.height = (rect[3] * 100) + '%';

      spot.addEventListener('mouseenter', function () {
        window.clearTimeout(leaveTimer);
        if (item === 'ledgerLeft' && !bookOpen) { return; }      // 书合着的时候没有左页
        setHover(item);
      });

      /* 离开时稍等一下再算数：从右页移到左页的那一瞬间光标不在任何一页上，
         立刻算"离开"的话书会合上，左页也就再也移不上去了。 */
      spot.addEventListener('mouseleave', function () {
        window.clearTimeout(leaveTimer);
        leaveTimer = window.setTimeout(function () { setHover(''); }, 80);
      });
      spot.addEventListener('click', function () {
        if (item.indexOf('ledger') === 0 && held && !bookOpen) { return; }
        click(item);
      });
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
