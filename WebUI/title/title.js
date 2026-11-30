/* ============================================================
   title.js —— 标题画面（试验）
   ------------------------------------------------------------
   房间和 YUI 在 Unity 里（TitleRoom 场景，TitleStage.cs），这一页只有几行字。

   和 C# 的往来（协议在 bridge.js）：
     发  ready                         这一页画好了
     发  title.hover   { item }        光标停在哪一项上（'' = 都没停），她据此换表情
     发  menu.start / menu.continue / menu.quit   和旧主菜单同名，WebSceneFlow 直接认
     发  settings.request / settings.changed
     收  menu.show     { hasSave }     有存档才显示「继续」
     收  settings.apply
   ============================================================ */

(function () {
  'use strict';

  var ITEMS = [
    { id: 'continue', label: '继续', needsSave: true },
    { id: 'start', label: '开始' },
    { id: 'settings', label: '设置' },
    { id: 'quit', label: '离开' }
  ];

  /* 那层光升满要多久，之后才发换场景的消息。和 title.css 里的 380ms 对齐。 */
  var LEAVE_MS = 420;

  var host = document.getElementById('title-items');
  var hasSave = false;
  var active = -1;
  var leaving = false;
  var hovered = null;

  function visibleItems() {
    return ITEMS.filter(function (item) { return !item.needsSave || hasSave; });
  }

  function render() {
    host.textContent = '';
    active = -1;

    visibleItems().forEach(function (item, index) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'title-item';
      button.textContent = item.label;

      button.addEventListener('mouseenter', function () { setActive(index); });
      button.addEventListener('mouseleave', function () { setActive(-1); });
      button.addEventListener('click', function () { run(item.id); });

      host.appendChild(button);
    });
  }

  function setActive(index) {
    var buttons = host.querySelectorAll('.title-item');
    active = index;

    for (var i = 0; i < buttons.length; i++) {
      buttons[i].classList.toggle('active', i === index);
    }

    var item = index >= 0 ? visibleItems()[index] : null;
    var id = item ? item.id : '';

    if (id !== hovered) {
      hovered = id;
      VNBridge.send('title.hover', { item: id });
    }
  }

  function leave(message) {
    if (leaving) { return; }

    if (!VNBridge.hasHost()) {
      console.log('[VN:title] 没有宿主（浏览器预览），' + message + ' 不发送。');
      return;
    }

    leaving = true;
    document.body.classList.add('title-leaving');
    document.getElementById('handoff-veil').classList.add('covered');

    window.setTimeout(function () { VNBridge.send(message, {}); }, LEAVE_MS);
  }

  function run(id) {
    if (leaving) { return; }

    if (id === 'start') { leave('menu.start'); }
    if (id === 'continue') { leave('menu.continue'); }
    if (id === 'quit') { VNBridge.send('menu.quit', {}); }

    if (id === 'settings') {
      /* 设置沿用现有那套界面。标题画面没有网页立绘，所以不给「立绘」那一页。 */
      Animus.open({
        kicker: '试 住 记 录',
        title: '设置',
        modules: ['sound', 'text', 'display'],
        escLabel: '返回',
        actions: []
      });
    }
  }

  document.addEventListener('keydown', function (event) {
    if (leaving || (window.Animus && Animus.isOpen())) { return; }

    var count = visibleItems().length;

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      var step = event.key === 'ArrowDown' ? 1 : -1;
      setActive(active < 0 ? (step > 0 ? 0 : count - 1) : (active + step + count) % count);
      event.preventDefault();
    } else if ((event.key === 'Enter' || event.key === ' ') && active >= 0) {
      run(visibleItems()[active].id);
      event.preventDefault();
    }
  });

  VNBridge.subscribe(function (type, payload) {
    if (type === 'menu.show') {
      hasSave = !!payload.hasSave;
      render();
    } else if (type === 'settings.apply') {
      AnimusSettings.apply(payload.settings || payload);
    }
  });

  AnimusSettings.handlers.changed = function (settings) {
    VNBridge.send('settings.changed', settings);
  };

  function fit() { VNStage.fit(document.getElementById('stage')); }

  window.addEventListener('resize', fit);
  fit();
  render();

  VNBridge.send('settings.request', {});

  /* 等第一帧真的画出来再说 ready（Unity 那边收到才把开场的遮挡撤掉）。 */
  window.requestAnimationFrame(function () {
    window.requestAnimationFrame(function () {
      VNBridge.send('ready', { mode: 'title' });
    });
  });
})();
