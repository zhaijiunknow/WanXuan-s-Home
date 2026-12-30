/* ============================================================
   谁的家 · VN 前端逻辑
   ------------------------------------------------------------
   核心设计：两种运行模式，同一份视图代码。

     standalone —— 浏览器里 JS 自己遍历剧本（用于视觉/节奏评审，无需 Unity）
     bridge     —— 接进 Unity 后，剧本遍历完全由 C# 的 StoryManager 负责，
                   JS 退化为"哑视图"：只渲染 + 回报玩家事件。

   这样做的好处：以后无论换成 Vuplex / UWB / 还是回退到原生 Unity UI，
   需要改的只有"谁遍历剧本"这一件事，UI 表现层不动。

   桥接协议（与 C# 侧约定，版本号必须一致）：
     C# → JS   story.load / marker.show / dialogue.show / choice.show
               / ending.show / ui.hide / ui.show
     JS → C#   ready / dialogue.advance / dialogue.typingComplete
               / choice.selected / ending.restart
   ============================================================ */

(function () {
  'use strict';

  /* ---------------- 常量 ---------------- */

  // 设计基准 1920x1080。缩放由共用的 stage.js 负责（见 fitStage），
  // 这里保留常量只是为了让下面写布局相关代码时有个可读的参照。
  var DESIGN_WIDTH = 1920;
  var DESIGN_HEIGHT = 1080;

  // 协议版本号**不在这里**。它在共用的 bridge.js 里（VNBridge.version），
  // 主菜单界面用的是同一个 —— 版本号分成两份一定会漂移。

  // 文字速度 / 自动播放间隔的**合理区间**（毫秒）。
  //
  // 注意：换算成滑杆刻度（0..100）的逻辑**不在这里** —— 滑杆只存在于
  // Animus 的设置页（animus/settings-module.js），本页只消费毫秒这个物理量。
  // 这里保留区间只是为了钳制 C# 发来的值：万一存档被手改成 0，
  // 打字机会变成"瞬间出字"，钳一下至少还看得出是设置不对劲而不是游戏坏了。
  // 这几个数字必须和 animus/settings-module.js 里的同名常量一致。
  var SPEED_SLOW_MS = 120;
  var SPEED_FAST_MS = 8;
  var AUTO_MIN_MS = 200;
  var AUTO_MAX_MS = 3000;

  // 中文标点后额外停顿，让朗读节奏更像人说话而不是打字机
  var PUNCTUATION_PAUSE = {
    '。': 240, '！': 250, '？': 250, '…': 200,
    '—': 150, '，': 95, '、': 95, '：': 95, '；': 110,
    '“': 60, '”': 130, '\n': 280
  };

  // 剧本里【立绘】YUI [xxx] 的 xxx → HUD 上显示的中文。
  // 前六个是三套 YUI 模型共有的动作分组名，hidden 是 [不在场]。
  // 本页不渲染立绘（那是 Unity 的事），这张表只给开发 HUD 用。
  var EXPRESSION_NAMES = {
    neutral: '平静', idle: '待机', happy: '放松',
    sad: '低落', angry: '警觉', surprised: '受惊', smile: '轻笑', listen: '凝视', shy: '躲闪', perfect: '完美', hidden: '不在场'
  };

  /* 选项轨迹记录用的兜底规则。
     正常情况下用的是剧本数据里的 story.rules（engine.js 持有）；
     bridge 模式下本页没有引擎，记录停留和沉默时就用这几个数。 */
  var FALLBACK_RULES = { dwellCapMs: 30000, stayMinMs: 350, tailStillAt: 0.7 };
  var CHOICE_TICK_MS = 100;

  /* 几段手画的线稿。都是常量，不含任何外部输入。
       TAIL_SVG        她的尾巴尖（沉默计时唯一的外露，贴在日历旁边的小纸片上）
       UNDER_SVG       光标指着的便签，最后一行下面那道线
       RING_SVG        选定的便签，字母上那个红圈
       CRUMBS_SVG      没选的便签被擦掉后留下的橡皮屑
       NAME_UNDERLINE  YUI 名字底下那一道 */
  var TAIL_SVG = '<svg viewBox="0 0 64 126" aria-hidden="true"><path d="M40 120 C 54 90, 8 76, 22 46 C 30 30, 52 26, 46 10"/></svg>';
  var UNDER_SVG = '<svg class="choice-under" viewBox="0 0 520 14" preserveAspectRatio="none" fill="none" stroke="#3a2d27" stroke-width="4" stroke-linecap="round" aria-hidden="true"><path d="M4 8 C 90 2, 150 13, 250 7 S 430 3, 516 8"/></svg>';
  var RING_SVG = '<svg class="choice-ring" width="88" height="84" viewBox="0 0 88 84" fill="none" stroke="#CF3D2F" stroke-width="6" stroke-linecap="round" aria-hidden="true"><path d="M50 8 C 20 4, 6 26, 8 46 C 10 70, 36 80, 58 74 C 80 68, 86 44, 76 24 C 70 12, 56 6, 40 10"/></svg>';
  var CRUMBS_SVG = '<svg class="choice-crumbs" width="120" height="30" viewBox="0 0 120 30" fill="#c9bfae" stroke="#55382B" stroke-width="1.5" aria-hidden="true"><ellipse cx="14" cy="18" rx="9" ry="4" transform="rotate(-20 14 18)"/><ellipse cx="46" cy="22" rx="12" ry="4" transform="rotate(12 46 22)"/><ellipse cx="78" cy="14" rx="7" ry="3"/><ellipse cx="104" cy="22" rx="10" ry="4" transform="rotate(-8 104 22)"/></svg>';
  var NAME_UNDERLINE = '<svg width="84" height="12" viewBox="0 0 150 12" preserveAspectRatio="none" fill="none" stroke="#2A211B" stroke-width="9" stroke-linecap="round" aria-hidden="true"><path d="M4 7 C 30 2, 44 11, 74 6 S 122 3, 146 7"/></svg>';

  /* 回看最多留这么多条，再多就把最早的丢掉。 */
  var LOG_MAX = 400;
  /* 记录页一页放几条存档。和桌面上那本笔记本一致。 */
  var SLOTS_PER_PAGE = 2;

  var THEMES = ['room', 'cocoa', 'cream'];
  var THEME_LABELS = {
    room: '木牌（场景衍生 · 默认）',
    cocoa: '暖棕（深色 · 磨砂玻璃）',
    cream: '奶油（浅色 · 磨砂玻璃）'
  };
  var BACKDROP_CLASSES = ['backdrop-day', 'backdrop-evening', 'backdrop-night'];
  var BACKGROUND_CLASS = { day: 'backdrop-day', evening: 'backdrop-evening', night: 'backdrop-night' };

  /* ============================================================
     右下角那行操作提示（`#hint`）
     ------------------------------------------------------------
     **它必须跟着当前状态走。** 原来它是一条写死在 index.html 里的
     「点击 / 空格 继续」，于是选项页和结局页上都在说同一句话 ——
     而那两个状态下"点击继续"是**做不到**的（advance() 见到选项层 /
     结局层就直接返回）。屏幕上写一件按不出的事，比不写更糟。

     三种状态三句话，见 setHint()。
     ============================================================ */
  var HINT_DIALOGUE = '';      // 正式界面上没有常驻的操作提示了（写完一句，纸条右下角那支铅笔会动）；#hint 现在只当临时的小条用

  /* ============================================================
     交接那层光（主菜单 → 游戏的无缝切换，后半段）
     ------------------------------------------------------------
     `index.html` 里它是 `covered`（第一帧就亮着），所以从主菜单过来时，
     Unity 换场景 + 这一页的加载过程全被它盖住 —— 那正是硬切会露出来的地方。
     收掉的时机：
       - 第一句话显示出来（showDialogue）—— 正好的那一下
       - 或者 HANDOFF_FALLBACK_MS 兜底：C# 万一没推 dialogue.show
         （存档坏了 / 桥接断了），玩家不能一直盯着一整块光

     ⚠ 那层光的样子（色值、时长）在 theme.css，和主菜单页共用一份；
       主菜单那半段在 menu/boot.js 的 leaveToGame()。
     ============================================================ */
  var HANDOFF_FALLBACK_MS = 2500;
  var handoffDropped = false;

  function dropHandoffVeil() {
    if (handoffDropped || !dom.handoffVeil) {
      return;
    }

    handoffDropped = true;

    /* ⚠ 本页**没有被那层光盖住**的时候，不要播"界面落位"。
       为什么：`game-arrive` 是从 opacity 0 开始的，而对话框那时**已经画出来了** ——
       对一个已经可见的元素重播入场动画，看起来就是"闪一下"。
       进游戏的过场现在由 Unity 侧的 ChapterTransition 负责（色块退完才放行剧本），
       所以本页的 veil 一直是透明的（没有 .covered），这里就不该再动它。
       浏览器里预览、或者以后没有那层过场时，veil 会带 .covered，那时才播落位动画。 */
    var wasCovered = dom.handoffVeil.classList.contains('covered');
    dom.handoffVeil.classList.remove('covered');

    if (!wasCovered) {
      return;
    }

    /* 光在收的同时**让界面自己落位**（对话框从下往上落一点、控制条稍后淡入，
       规则在 style.css 的 `body.handoff-arriving`）。 */
    document.body.classList.add('handoff-arriving');

    window.setTimeout(function () {
      document.body.classList.remove('handoff-arriving');
    }, 1000);
  }

  /* ============================================================
     反方向：游戏 → 主菜单（同一层光的另一半）
     ------------------------------------------------------------
     和 menu/boot.js 的 leaveToGame() 是同一件事的反方向，理由也一样：
     换场景要时间 —— 主菜单场景里的 WebView 是全新对象，CEF 要重新启动、
     主菜单页要重新加载，中间那 1~3 秒屏幕上是空的。
     **先把光升起来，再发消息**；先发的话玩家看到的是"本页没了、房间还在原地"。

     Unity 侧还有一层同色的光（Assets/Scripts/UI/HandoffVeil.cs）会在换场景那一帧
     接住，一直亮到主菜单页发来 ready —— 所以这里只要把本页这层升起来，
     两层光的交接就看不出接缝。

     四个出口都走这里：暂停菜单那颗「回主菜单」、暂停菜单瓦片里的「回主菜单」、
     控制条上那颗、以及 M 键。

     ⚠ 300ms = 本页那层光升起来的时长（style.css 的 body.leaving-to-menu）。
        改这里要连着 style.css 一起改。
        退出游戏（menu.quit）**不走这里**：那是退出进程，不需要过场。
     ============================================================ */
  var LEAVING_TO_MENU_MS = 300;
  var leavingToMenu = false;

  function leaveToMenu() {
    /* 连按两下不该发两条消息 */
    if (leavingToMenu) {
      return;
    }

    /* 浏览器里预览时没有宿主，发了也没人接 —— 那就别演退场，
       否则页面会亮成一片然后停在那里（同 leaveToGame）。 */
    if (!VNBridge.hasHost()) {
      console.log('[VN] 没有宿主（浏览器预览），ui.menu 不发送、也不演退场。');
      return;
    }

    leavingToMenu = true;

    /* 暂停菜单先收掉：要盖住的是**游戏画面**，不是菜单自己。 */
    if (window.Animus && typeof Animus.close === 'function') {
      Animus.close();
    }

    /* **升光，不切黑。**
       和主菜单页的退场是同一套：先让当前主题的那片光铺满，再发消息 ——
       C# 就在这片光里换场景（Unity 侧的 MosaicReveal 铺的是同一片光），
       然后由主菜单场景补上动态（光一块块让开 → 马赛克 → 变清晰 → 出 UI）。
       规则在 style.css 的 body.leaving-to-menu，时长和下面这个数对齐。 */
    document.body.classList.add('leaving-to-menu');

    /* 光要真的升起来：`leaving-to-menu` 只管时长（style.css），
       让它不透明的是 `.covered`（theme.css 里那条）。两个都要。 */
    if (dom.handoffVeil) {
      dom.handoffVeil.classList.add('covered');
    }

    window.setTimeout(function () {
      send('ui.menu', {});
    }, LEAVING_TO_MENU_MS);
  }

  /* ---------------- DOM ---------------- */

  var dom = {};

  /* ---------------- 状态 ---------------- */

  var state = {
    mode: 'standalone',
    story: null,
    byId: {},
    indexById: {},
    total: 0,

    currentId: null,
    currentStep: null,

    /* 剧情规则引擎（engine.js）。只有 standalone 模式、且剧本是带规则的
       新格式时才有；bridge 模式下规则归 C#，这里是 null。 */
    engine: null,
    /* 现在是试住的第几天（右上角那个角标）。0 = 不显示。 */
    day: 0,
    /* 刚路过的章标题，等下一个场景标题出来时一起显示。 */
    pendingChapter: '',
    bannerTimer: null,

    webDriven: false,    // 在 Unity 里、但剧情由本页自己走（见 beginFromHost）
    expression: 'neutral',
    fullText: '',
    fx: null,            // 这一句的文字特效打字机（FxText.typer）；fullText 是去掉标记后的纯文字
    typedLength: 0,
    typing: false,
    typeTimer: null,
    autoTimer: null,
    walkUntil: 0,

    auto: false,
    fast: false,
    hidden: false,
    hud: false,
    theme: 'room',

    /* 右下角提示**当前该是哪一句**（见 HINT_DIALOGUE / setHint）。
       存下来是为了让 toast 能回到"这一档"的那句，而不是写死回"点击继续"。 */
    hint: HINT_DIALOGUE,
    toastTimer: null,

    /* 打开暂停菜单时"是不是菜单把自动播放停掉的"。
       有这个标记才能做到：玩家自己按 A 关掉的自动，不会因为开关一次菜单被打开。 */
    autoPausedByMenu: false,
    // 这两项默认关：在 MainRoom 里真实背景是 3D 房间，CSS 假背景与角色站位参考层
    // 都只是评审工具，不该在游戏里默认出现。浏览器里想看得按 B / G 手动打开。
    previewBackdrop: false,
    showGuides: false,
    fontLoaded: null,        // null=检测中 true/false=结果
    keyCount: 0,             // 收到的按键次数（诊断用，按 D 看 HUD）
    lastKey: '（无）',

    // 只读镜像：设置由 C# 持有（UiSettingsStore + PlayerPrefs），
    // 这里存的是 C# 通过 settings.apply 下发的副本，只影响打字机节奏和自动播放间隔。
    // 设置界面在**主菜单场景**里，本页不提供设置界面。
    //   textSpeed  每字毫秒
    //   autoDelay  自动播放的基础等待毫秒
    //   volume     0..1（本页不用，只是跟 C# 保持一致）
    //   fullscreen 同上
    settings: {
      textSpeed: 34,
      autoDelay: 900,
      volume: 1,
      fullscreen: false
    },

    background: 'day',

    /* 现在在哪（左上角的场景条）：场景名、时段。记录页的「现在」也用它。 */
    place: { title: '', when: '' },

    /* 盖在游戏上的那一页：'' 没有、'log' 回看、'book' 记录（翻开的笔记本）。
       开着的时候剧情停着：不推进、选项的计时暂停、自动播放先关掉（关上再恢复）。 */
    overlay: '',
    autoPausedByOverlay: false,
    inSettings: false,

    /* 回看：走过的台词、换场、做过的选择，按先后。读档和重新开始时清空。 */
    log: [],

    /* 日报（overlay 的第三种，'paper'）。got 是已经送到的最新一期在 story.papers 里的序号（-1 = 还没送来过），
       at 是纸页上正翻到哪一期。 */
    paper: { got: -1, at: 0 },

    /* 记录页。slots 是 C# 给的存档清单（新的在前）；now 是翻开本子之前截的那张画面的地址；
       pending 是确认便签上点「是」之后要做的事。 */
    book: { slots: [], max: 10, page: 0, now: '', wait: null, pending: null },

    /* 选完之后便签的收场动画要播一小会儿，这是那个定时器。 */
    choiceTimer: null
  };

  /* ============================================================
     初始化
     ============================================================ */

  function init() {
    cacheDom();
    bindEvents();
    bindPauseHandlers();
    fitStage();

    // 若宿主（Unity）已注入桥接对象，直接进入 bridge 模式。
    // VNBridge.hasHost() 只是**初步判断**，真正的判据是"收到过 C# 的消息"
    // （VNBridge.hostSpoken）—— 见下面 3 秒兜底那段。
    state.mode = VNBridge.hasHost() ? 'bridge' : 'standalone';

    applyTheme(state.theme);

    /* 对话的那条纸和回看那一页，上沿是撕出来的。 */
    tearEdge(document.querySelector('#strip-paper i'), 7);
    tearEdge(document.querySelector('#log-paper i'), 11);

    /* 评审用：?save=1 在浏览器里假装有几条存档（没有 Unity 时记录页是空的）。 */
    if (queryParam('save') && !VNBridge.hasHost()) {
      ['N4-2', 'N3-1', 'N2-1', 'N1-1', 'N0-2'].forEach(function (id, index) {
        state.book.slots.push({ id: 'demo' + index, stepId: id, title: '', time: '12-0' + (7 - index) + ' 21:4' + index, image: 'settings/preview/desk_wide.jpg' });
      });
    }

    // 初值同步到控制条与元素可见性。
    // 两处都要做：控制条按钮的激活状态，以及元素本身的 hidden 类
    //（HTML 里已带 hidden 防闪烁，这里保证与状态一致）。
    setControlActive('backdrop', state.previewBackdrop);
    setControlActive('guides', state.showGuides);
    dom.backdrop.classList.toggle('hidden', !state.previewBackdrop);
    dom.characterSlot.classList.toggle('hidden', !state.showGuides);
    updateHud();
    detectFont();

    /* 「画好了」—— Unity 侧那层光（HandoffVeil.cs）等的就是这一条，收到才敢收光。
       进游戏时 CEF 要在这个场景里重新启动，那 1~3 秒屏幕上什么都没有。

       **要等两个 rAF 再发，不能直接发**：rAF 的回调跑在"这一帧即将被画出来"之前，
       所以在第一个 rAF 里发，画面其实还没上屏 —— 那边一收光就露出真实场景，
       紧接着本页画出来，又是一次闪白（实测过就是这个观感）。
       嵌两层就落到了**第一帧画完之后**，收光那一刻底下已经是这层同色的光了。 */
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () {
        send('ready', { mode: state.mode });
      });
    });

    /* 交接那层光的兜底：万一 C# 一直没推 dialogue.show（存档坏了、桥接断了），
       玩家不能一直盯着一整块光。正常路径在 showDialogue 里就收掉了。 */
    window.setTimeout(dropHandoffVeil, HANDOFF_FALLBACK_MS);

    // 主动问 C# 要当前设置（文字速度 / 自动播放间隔）。
    // 用"页面主动问"而不是"C# 主动推"：主动推必须踩准"网页还没加载完 /
    // 桥接还没连上"的时机，而网页自己知道自己什么时候准备好了。
    // 浏览器里没人接这条消息，state.settings 就保持 HTML 侧的默认值，不影响预览。
    send('settings.request', {});

    /* 评审用的两个地址参数（只在浏览器里直接打开时有意义）：
         ?hud=1        一打开就显示开发 HUD
         ?goto=步骤id   从指定的步骤开始，比如 ?goto=N1-2 直接看那个选择节点 */
    if (queryParam('hud')) { toggleHud(); }

    if (state.mode === 'standalone') {
      loadStory().then(function (story) {
        if (!story || !story.steps || !story.steps.length) {
          showToast('没有可用的剧本数据');
          return;
        }
        prepareStory(story);
        startStory();
      });
    } else {
      // bridge 模式下等 C# 发 story.load；同时先尝试本地 story.js 供 HUD 显示进度
      loadStory().then(function (story) {
        if (!state.webDriven && story && story.steps && story.steps.length) {
          prepareStory(story, true);
        }
      });

      // 保险：如果在 3 秒内一条 C# 消息都没收到，说明这次并不是由 C# 驱动
      // （比如只是想单独看一眼界面效果），那就退回 standalone 自己播放样本，
      // 免得画面一片空白、看起来像坏了。
      window.setTimeout(function () {
        if (VNBridge.hostSpoken) {
          return;
        }

        console.log('[VN] 3 秒内没有收到 C# 消息，退回 standalone 模式，自行播放样本剧本。');
        state.mode = 'standalone';
        updateHud();

        loadStory().then(function (story) {
          if (!story || !story.steps || !story.steps.length) {
            return;
          }
          prepareStory(story);
          startStory();
        });
      }, 8000);   // 给 C# 留够时间：它收到 ready 后会回 story.start（见 beginFromHost），引擎启动慢时 3 秒不够
    }
  }

  function cacheDom() {
    dom.stage = document.getElementById('stage');
    dom.backdrop = document.getElementById('backdrop');
    dom.characterSlot = document.getElementById('character-slot');
    dom.chapterBanner = document.getElementById('chapter-banner');
    dom.dialogueLayer = document.getElementById('dialogue-layer');
    dom.namePlate = document.getElementById('name-plate');
    dom.dialogueText = document.getElementById('dialogue-text');
    dom.advanceIndicator = document.getElementById('advance-indicator');
    dom.choiceLayer = document.getElementById('choice-layer');
    dom.dayBadge = document.getElementById('day-badge');
    dom.endingLayer = document.getElementById('ending-layer');
    dom.endingOrnament = document.getElementById('ending-ornament');
    dom.endingTitle = document.getElementById('ending-title');
    dom.endingMessage = document.getElementById('ending-message');
    dom.endingRestart = document.getElementById('ending-restart');
    dom.hint = document.getElementById('hint');
    dom.controls = document.getElementById('controls');
    dom.hud = document.getElementById('dev-hud');
    dom.handoffVeil = document.getElementById('handoff-veil');

    dom.place = document.getElementById('place');
    dom.calendar = document.getElementById('calendar');
    dom.calendarNum = document.getElementById('calendar-num');
    dom.tabs = document.getElementById('tabs');
    dom.log = document.getElementById('log');
    dom.logScroll = document.getElementById('log-scroll');
    dom.logLines = document.getElementById('log-lines');
    dom.logEmpty = document.getElementById('log-empty');
    dom.paper = document.getElementById('paper');
    dom.paperBody = document.getElementById('paper-body');
    dom.paperDay = document.getElementById('paper-day');
    dom.paperItems = document.getElementById('paper-items');
    dom.paperNo = document.getElementById('paper-no');
    dom.paperOlder = document.getElementById('paper-older');
    dom.paperNewer = document.getElementById('paper-newer');
    dom.book = document.getElementById('book');
    dom.bookEntries = document.getElementById('book-entries');
    dom.bookEmpty = document.getElementById('book-empty');
    dom.bookPageNo = document.getElementById('book-pageno');
    dom.bookNowImg = document.getElementById('book-now-img');
    dom.bookNowCap = document.getElementById('book-now-cap');
    dom.bookWrite = document.getElementById('book-write');
    dom.bookAsk = document.getElementById('book-ask');
    dom.bookAskText = document.getElementById('book-ask-text');
    dom.bookAskSub = document.getElementById('book-ask-sub');
    dom.bookAskYes = document.getElementById('book-ask-yes');
  }

  /** 给一张纸做出撕出来的上沿：一串不齐的小齿（clip-path）。seed 定了，每次打开都是同一道边。 */
  function tearEdge(element, seed) {
    if (!element) { return; }

    var random = function () { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    var points = ['0 9px'];
    for (var x = 0; x <= 1620; x += 18) { points.push(x + 'px ' + (4 + random() * 9).toFixed(1) + 'px'); }
    points.push('1620px 100%', '0 100%');
    element.style.clipPath = 'polygon(' + points.join(',') + ')';
  }

  /* ============================================================
     舞台缩放：1920x1080 等比铺满，多余的边留黑
     ============================================================ */

  function fitStage() {
    // 实现在共用的 stage.js —— 主菜单界面用的是同一个函数。
    // 两个界面的设计基准都是 1920x1080，缩放算法必须逐字一致。
    VNStage.fit(dom.stage);
  }

  /* ============================================================
     剧本数据
     ============================================================ */

  /** 动态加载一个 <script>。story.js 走这条路，因为 <script> 不受 file:// 的 CORS 限制。 */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var element = document.createElement('script');
      element.src = src;
      element.onload = function () { resolve(); };
      element.onerror = function () { reject(new Error('加载失败：' + src)); };
      document.head.appendChild(element);
    });
  }

  /** 从 story.js 读剧本。Unity 导出的内容是 window.VN_STORY = {...} */
  function loadStoryFromScript() {
    /* ?story=draft：预览还没写完的草稿（node WebUI/tools/build-story.js --draft 生成的 story.draft.js）。 */
    var source = queryParam('story') === 'draft' ? 'story.draft.js' : 'story.js';

    return loadScript(source).then(function () {
      var story = window.VN_STORY;
      if (story && story.steps && story.steps.length) {
        console.log('[VN] 已载入 story.js，共 ' + story.steps.length + ' 步');
        return story;
      }
      throw new Error('story.js 里没有有效 steps');
    });
  }

  /** 兼容 story.json（用本地 http 服务打开时可用）。 */
  function loadStoryFromFetch() {
    // file:// 下 fetch 必然被 CORS 拒绝（CEF 会把这段报错打进 Unity Console，
    // 内容是 "Access to fetch ... has been blocked by CORS policy"，看着吓人但无害）。
    // 既然注定失败，就不要发这个请求 —— 少一条误导性的红字。
    if (window.location.protocol === 'file:') {
      return Promise.reject(new Error('file:// 下跳过 fetch：必然被 CORS 拒绝'));
    }

    return fetch('story.json', { cache: 'no-store' })
      .then(function (response) {
        if (!response.ok) { throw new Error('没有 story.json'); }
        return response.json();
      })
      .then(function (data) {
        if (data && data.steps && data.steps.length) {
          console.log('[VN] 已载入 story.json，共 ' + data.steps.length + ' 步');
          return data;
        }
        throw new Error('story.json 里没有有效 steps');
      });
  }

  function loadLegacy() {
    if (window.VN_LEGACY) { return Promise.resolve(window.VN_LEGACY); }
    return loadScript('story.legacy.js').then(function () { return window.VN_LEGACY; });
  }

  function loadStory() {
    if (queryParam('story') === 'legacy') { return loadLegacy(); }
    // 顺序有讲究：
    //   1) story.js  —— <script> 加载不受 file:// 的 CORS 限制。
    //                  嵌进 CEF / WebView 时只有这一条能成，fetch 必被拒。
    //   2) story.json —— 用本地 http 服务打开时的备用格式。
    //   3) 内置样本  —— 保证任何情况下打开都有东西可看。
    return loadStoryFromScript()
      .catch(function () { return loadStoryFromFetch(); })
      .catch(function () {
        var sample = window.VN_SAMPLE_STORY;
        console.log('[VN] 未找到 story.js / story.json，回退到内置样本（'
          + (sample && sample.steps ? sample.steps.length : 0) + ' 步）。'
          + ' 完整数据请运行 node WebUI/tools/build-story.js 生成 story.js。');
        return sample || null;
      });
  }

  function prepareStory(story, forHudOnly) {
    if (!forHudOnly) {
      state.story = story;
      var miao = story.storyId === 'miao';
      document.body.classList.toggle('miao', miao);
      dom.calendar.querySelector('.head').textContent = miao ? '占领' : '试住';
      dom.calendar.querySelector('.foot').textContent = miao ? '天' : '共 30 天';
      document.title = story.storyTitle + ' · 游戏界面';
    }
    state.byId = {};
    state.indexById = {};
    state.total = story.steps.length;

    for (var i = 0; i < story.steps.length; i++) {
      var step = story.steps[i];
      if (!step || !step.id) { continue; }
      state.byId[step.id] = step;
      state.indexById[step.id] = i;
    }

    /* 引擎只在"本页自己遍历剧本"时才建。forHudOnly 是 bridge 模式下
       为了让 HUD 有进度可看才载入的那一份，那时规则归 C#。
       旧格式的剧本没有 rules，也不建 —— 那种剧本的选项自己带着 next。 */
    state.engine = (!forHudOnly && window.VNEngine && story.rules)
      ? VNEngine.create(story)
      : null;
  }

  function queryParam(name) {
    try {
      return new URLSearchParams(window.location.search).get(name) || '';
    } catch (error) {
      return '';
    }
  }

  /** 某一步所在的场景是第几天：往回找最近一个带 day 的场景标题。 */
  function dayAt(id) {
    var index = state.indexById[id];
    var steps = state.story ? state.story.steps : [];

    for (var i = index; i >= 0 && i < steps.length; i--) {
      if (steps[i].type === 'marker' && typeof steps[i].day === 'number') {
        return steps[i].day;
      }
    }

    return 0;
  }

  /** 从头开始（standalone）。带 ?goto= 时从指定的步骤开始。 */
  function startStory() {
    var story = state.story;
    if (!story || !story.steps || !story.steps.length) { return; }

    if (state.engine) { state.engine.reset(); }
    state.pendingChapter = '';
    state.log = [];

    var first = story.steps[0].id;
    var wanted = queryParam('goto');
    var target = (wanted && lookup(wanted)) ? wanted : first;
    if (story.storyId === 'miao' && /^L\d{4}$/.test(wanted)) {
      var line = Number(wanted.slice(1));
      var matches = story.steps.filter(function (s) { return s.line === line; });
      var match = matches.find(function (s) { return s.type === 'dialogue'; }) || matches[0];
      if (match) { target = match.id; }
    }
    state.expression = lastBefore(target, function (s) { return s.expression; }) || 'neutral';

    setDay(target === first ? 0 : dayAt(target));
    resetPaper(target);
    placeBefore(target);
    goTo(target);
  }

  /** 从一场的中间开始（?goto=、读档）时，goTo 不会路过这一场的标题，场景条要自己补上。 */
  function placeBefore(target) {
    var scene = lastBefore(target, function (step) { return step.type === 'marker' && !step.chapter && step; });
    if (scene && scene.id !== target) { setPlace(scene.markerTitle, scene.when); }
  }

  function lookup(id) {
    return (id && state.byId[id]) ? state.byId[id] : null;
  }

  /* ============================================================
     剧本遍历（仅 standalone 模式使用）
     ============================================================ */

  function goTo(id) {
    var step = lookup(id);
    var guard = 0;

    // 两类步骤不产生画面，处理完就继续往前：
    //   marker  只更新标题 / 时段 / 第几天
    //           —— 与 Unity 侧 StoryManager.ExecuteStep 对 Marker 的处理一致
    //   控制步  cond / jump / dispatch / judge，下一步去哪由引擎决定
    while (step && guard++ < 500) {
      if (step.expression) { state.expression = step.expression; }      // 【立绘】标注：她现在是什么表情 / 在不在场

      if (step.type === 'marker') {
        showMarker(step);
        applyBackground(step.background);
        id = step.next;
      } else if (state.engine && state.engine.isControl(step)) {
        id = state.engine.next(step);
      } else {
        break;
      }

      step = lookup(id);
    }

    if (state.pendingChapter) {
      /* 章标题后面没跟场景标题（正常剧本里不会出现），那就单独显示它 */
      showChapterBanner(state.pendingChapter);
      state.pendingChapter = '';
    }

    if (!step) {
      // 悬空链接。Unity 侧 StoryManager 遇到这种情况会直接 FinishStory，
      // 这里也照做，并把问题喊出来，不要让玩家卡在一个没有反馈的画面上。
      console.warn('[VN] 悬空链接（目标不存在）：', id);
      showEnding({ endingTitle: '脚本错误', endingMessage: '剧情链接断开：' + id + '\n请重新导入剧本并查看剧本图自检日志。' });
      return;
    }

    if (step.expression) { state.expression = step.expression; }

    state.currentId = id;
    state.currentStep = step;
    // 自动播放等走到门边再接敲门/回话；手动翻页不锁输入，读档和快进也不用等。
    state.walkUntil = state.webDriven && step.walkSeconds && !state.restoring && !state.fast && !MiaoStage.reduced()
      ? performance.now() + step.walkSeconds * 1000 + 200 : 0;
    execute(step);
    reportStep(id);
  }

  function execute(step) {
    MiaoSound.enter(state, step);
    MiaoStage.enter(step, state.fast, state.story.storyId === 'miao', state.restoring);
    switch (step.type) {
      case 'narration':
      case 'dialogue':
        showDialogue(step);
        break;
      case 'choice':
        showChoices(step);
        break;
      case 'end':
        showEnding(step);
        break;
      default:
        console.warn('[VN] 未知步骤类型：', step.type, step.id);
        break;
    }
  }

  /* ============================================================
     对话
     ============================================================ */

  function showDialogue(step) {
    hideChoices();
    hideEnding();
    applyBackground(step.background);
    document.body.classList.remove('ui-hidden');
    state.hidden = false;
    setControlActive('hide', false);

    /* 谁在说，写在页边线左边；字的样子跟着说话的人走（见 speakerClass）。
       旁白没有名字，正文是铅笔写的；「我」也是铅笔。 */
    var speaker = step.speaker || '';
    var voice = speakerClass(speaker);
    dom.namePlate.className = speaker ? voice + lengthClass(speaker) : 'hidden';
    dom.namePlate.textContent = speaker;
    if (speaker) { dom.namePlate.insertAdjacentHTML('beforeend', NAME_UNDERLINE); }
    dom.dialogueLayer.classList.toggle('me', voice === 'me');
    dom.dialogueLayer.classList.toggle('tell', voice === 'tell');

    logPush({ kind: 'line', who: speaker, text: step.content || '' });
    if (typeof step.paper === 'number') { deliverPaper(step.paper); }      // 这一句带着一期日报

    /* 提示语回到"对话"这一档 —— 上一句可能是选项或结局页留下的。 */
    setHint(HINT_DIALOGUE);

    /* 第一句话来了 → 把那层交接的光收掉（从主菜单进来的那一下的收尾）。
       放在这里而不是 init()：要等画面真的有东西可看再收，
       否则会先露出一个空对话框、再露出文字。 */
    dropHandoffVeil();

    startTyping(step.content || '');
    updateHud();
  }

  /** 说话的人归哪一类：yui（墨色、粗、底下一道线）、me（铅笔）、tell（旁白，没有名字）、other（其他人，墨色）。 */
  function speakerClass(speaker) {
    if (!speaker) { return 'tell'; }
    if (speaker === '林悠怡' || speaker === '陌生猫娘' || speaker === '悠怡' || speaker === 'YUI' || speaker === '？？？') { return 'yui'; }      // 1-4 之前她还没报名字
    if (speaker === '我') { return 'me'; }
    return 'other';
  }

  /** 名字长了字要小一点，才放得进页边那一栏。 */
  function lengthClass(speaker) {
    return speaker.length >= 5 ? ' len5' : speaker.length === 4 ? ' len4' : '';
  }

  function startTyping(text) {
    stopTyping();

    /* 文字里可以带特效标记（{红+抖|出去。}，语法见 fx-text.js）。
       打字机按去掉标记后的纯文字走，画到页面上的事交给 FxText。 */
    state.fx = window.FxText ? FxText.typer(dom.dialogueText, text) : null;
    state.fullText = state.fx ? state.fx.plain : text;
    dom.dialogueText.classList.toggle('dense', state.fullText.length > 78);
    state.typedLength = 0;
    state.typing = true;

    dom.advanceIndicator.classList.add('hidden');
    renderText('');
    cancelAuto();

    if (state.fast) {
      completeTyping();
      return;
    }

    typeTick();
  }

  function typeTick() {
    if (!state.typing) { return; }

    if (state.typedLength >= state.fullText.length) {
      completeTyping();
      return;
    }

    var ch = state.fullText.charAt(state.typedLength);
    state.typedLength++;
    MiaoSound.tick(state, ch);
    renderText(state.fullText.slice(0, state.typedLength));

    /* {慢|…} 里的字打得慢四倍。 */
    var slow = (state.fx && state.fx.slowAt(state.typedLength - 1)) ? 4 : 1;
    var delay = state.settings.textSpeed * slow + (PUNCTUATION_PAUSE[ch] || 0);
    // 敲门声按字落在纸上。快进/补全走 completeTyping，不会把剩余动作挤在一起。
    if (ch === '咚' && state.currentStep.effect === 'knock') {
      MiaoStage.knock();
      delay += 105;
    }
    // 原稿指定的呼吸点，例如暗号看似忘词，半拍后才把包袱抖出来。
    var beat = state.currentStep && state.currentStep.beat;
    if (beat && state.typedLength === beat.after) { delay += beat.ms; }
    state.typeTimer = window.setTimeout(typeTick, delay);
  }

  function completeTyping() {
    stopTyping();
    state.typing = false;
    state.typedLength = state.fullText.length;
    renderText(state.fullText);
    dom.advanceIndicator.classList.remove('hidden');

    // 关键回执：打字机由前端驱动时，C# 必须知道"文字已经显示完"，
    // 否则玩家在打字过程中点击会丢事件、或自动播放会踩到节奏。
    send('dialogue.typingComplete', { stepId: state.currentId });

    if (state.auto) { scheduleAuto(); }
  }

  function stopTyping() {
    if (state.typeTimer !== null) {
      window.clearTimeout(state.typeTimer);
      state.typeTimer = null;
    }
  }

  function renderText(text) {
    var old = dom.dialogueText.querySelector('.caret');
    if (old) { old.parentNode.removeChild(old); }

    /* 有特效时只往后补字，不重画已经在页面上的字 —— 否则它们的动画每打一个字就重来一次。 */
    if (state.fx) { state.fx.reveal(text.length); } else { dom.dialogueText.textContent = text; }

    if (state.typing) {
      var caret = document.createElement('span');
      caret.className = 'caret';
      dom.dialogueText.appendChild(caret);
    }
  }

  /* ============================================================
     选项
     ============================================================ */

  /* ============================================================
     选项轨迹记录
     ------------------------------------------------------------
     这个游戏里"怎么选的"和"选了什么"一样要紧：在哪一项上停了多久、
     来回换了几次、是不是一直没选，都会进剧情（见 完整剧本.txt 附录第三节）。

     本页只负责**量**，不负责**判**：
       量   停留 / 切换 / 用时 / 沉默超时，连同原始事件序列
       判   算不算犹豫、向量加多少 —— standalone 归 engine.js，bridge 归 C#

     几条规矩：
       · 界面上不出现任何数字或倒计时。沉默计时唯一的外露是选项旁那段尾尖：
         计时走着的时候它慢慢摆，剩最后三成时停住。
       · 计时用的是"有效时间"：页面不可见、暂停菜单开着时不走。
         （「隐藏 UI」不算暂停：那个模式下选项层本来就还在屏幕上。）
       · 悬停不足 stayMinMs 不算一次停留 —— 鼠标从第一项划到第三项会路过
         第二项，那不是"切换"。
       · 单次停留超过 dwellCapMs 之后的时间不计（玩家多半是走开了）。
       · 直接按 A/B/C 确认 = 没有任何停留。那是"笃定"的合法输入。
     ============================================================ */

  var track = null;

  function choicePaused() {
    return document.hidden || state.inSettings || !!state.overlay || (window.Animus && Animus.isOpen());
  }

  function startTracking(step, tail) {
    stopTracking();

    track = {
      step: step,
      rules: (state.engine && state.engine.rules) || FALLBACK_RULES,
      tail: tail,
      active: 0,             // 有效时间（毫秒）
      segment: 0,            // 当前这一段停留已经多久
      lastTick: Date.now(),
      hover: null,           // 现在停在哪一项上（选项的 key），没有就是 null
      dwell: {},             // key → 累计停留毫秒
      stays: [],             // 算数的停留，按先后；相邻不重复
      trace: [{ t: 0, e: 'shown' }],
      timer: window.setInterval(tickChoice, CHOICE_TICK_MS)
    };
  }

  function stopTracking() {
    if (track) {
      window.clearInterval(track.timer);
      track = null;
    }
  }

  /** 把上一次 tick 到现在的时间记进去。返回 false 表示这段时间不算。 */
  function accrueChoiceTime() {
    var now = Date.now();
    var dt = now - track.lastTick;
    track.lastTick = now;

    if (choicePaused() || track.segment >= track.rules.dwellCapMs) {
      return false;
    }

    track.active += dt;
    track.segment += dt;

    if (track.hover) {
      track.dwell[track.hover] = (track.dwell[track.hover] || 0) + dt;
    }

    return true;
  }

  function tickChoice() {
    if (!track) { return; }

    accrueChoiceTime();
    if (state.hud) { updateHud(); }

    var silence = track.step.silence;
    if (!silence || !silence.ms) { return; }

    if (track.step.rift) { MiaoStage.squeeze(track.active / silence.ms); }
    if (track.tail) {
      track.tail.classList.toggle('still', track.active >= silence.ms * track.rules.tailStillAt);
    }

    if (track.active >= silence.ms) {
      finishChoice(null, true);
    }
  }

  function commitStay() {
    if (track.hover && track.segment >= track.rules.stayMinMs &&
        track.stays[track.stays.length - 1] !== track.hover) {
      track.stays.push(track.hover);
    }
  }

  /** 光标（或键盘焦点）移到了某一项上；离开所有选项时传 null。 */
  function setChoiceHover(key) {
    if (!track || track.hover === key) { return; }

    accrueChoiceTime();
    commitStay();

    track.hover = key;
    track.segment = 0;

    /* 用键盘在选项之间移动时，便签也要有"指着"的样子（鼠标靠 :hover，这里补一个类）。 */
    var slips = dom.choiceLayer.querySelectorAll('.choice-button');
    for (var i = 0; i < slips.length; i++) {
      slips[i].classList.toggle('hover', !!key && slips[i].getAttribute('data-choice-key') === key);
    }
    track.trace.push({ t: Math.round(track.active), e: key ? 'enter' : 'leave', k: key || '' });
  }

  /**
   * 把一条选项拆成一行一行。
   *   · 引号里的是话（say），其余是行动（do）。剧本保证一个节点里只有一种（附录第一节），这里两种都认。
   *   · 一句一行；一句太长（超过 max 个字）就在逗号处断开。不会在词中间断。
   *   · 相邻两句都很短（加起来不超过 11 个字）就并成一行：「不睡了。坐在玄关等。」
   */
  function choiceLines(text, maxDo, maxSay) {
    var out = [];
    var last = 0;
    var match;
    var quote = /“([^”]*)”/g;

    function add(kind, piece, max) {
      var mine = [];

      (piece.match(/[^。？！]+[。？！]*/g) || []).forEach(function (sentence) {
        if (sentence.length <= max) { mine.push(sentence); return; }

        var line = '';
        (sentence.match(/[^，：；]+[，：；]*/g) || []).forEach(function (clause) {
          if (line && (line + clause).length > max) { mine.push(line); line = ''; }
          line += clause;
        });
        if (line) { mine.push(line); }
      });

      for (var i = 0; i < mine.length; i++) {
        var whole = /[。？！]$/.test(mine[i]);
        if (i + 1 < mine.length && whole && (mine[i] + mine[i + 1]).length <= 11) { mine[i + 1] = mine[i] + mine[i + 1]; continue; }
        out.push({ kind: kind, text: mine[i] });
      }
    }

    while ((match = quote.exec(text))) {
      if (match.index > last) { add('do', text.slice(last, match.index), maxDo); }
      add('say', match[1], maxSay);
      last = quote.lastIndex;
    }
    if (last < text.length) { add('do', text.slice(last), maxDo); }
    return out;
  }

  /** 便签上的字。字号按这一条的长短分三档：短的字大、便签小。 */
  function buildChoiceWords(label) {
    var words = document.createElement('div');
    var length = label.replace(/[“”]/g, '').length;
    var size = length <= 6 ? 's' : length <= 15 ? 'm' : 'l';
    words.className = 'choice-words ' + size;

    /* 带文字特效标记的选项不拆行（标记会被拆坏），整条交给 FxText。 */
    if (label.indexOf('{') >= 0 && window.FxText) {
      var whole = document.createElement('div');
      whole.className = 'do';
      FxText.set(whole, label);
      words.appendChild(whole);
      return words;
    }

    var lines = choiceLines(label, size === 'l' ? 16 : 13, size === 'l' ? 11 : 9);

    lines.forEach(function (line, at) {
      var row = document.createElement('div');
      row.className = line.kind;

      if (line.kind === 'say') {
        /* 一段话占了几行：「 只在第一行前面，」 只在最后一行后面。 */
        var opens = at === 0 || lines[at - 1].kind !== 'say';
        var closes = at === lines.length - 1 || lines[at + 1].kind !== 'say';
        if (opens) { row.insertAdjacentHTML('beforeend', '<i>「</i>'); }
        row.appendChild(document.createTextNode(line.text));
        if (closes) { row.insertAdjacentHTML('beforeend', '<i>」</i>'); }
      } else {
        row.textContent = line.text;
      }

      words.appendChild(row);
    });

    return words;
  }

  function showChoices(step) {
    stopTyping();
    state.typing = false;
    cancelAuto();
    window.clearTimeout(state.choiceTimer);
    state.choiceTimer = null;
    dom.dialogueLayer.classList.add('hidden');      // 纸条缩下去，只露上沿和索引贴
    hideEnding();
    applyBackground(step.background);

    var choices = step.choices || [];
    dom.choiceLayer.innerHTML = '';
    dom.choiceLayer.className = 'show' + (choices.length > 3 ? ' four' : '');

    for (var i = 0; i < choices.length; i++) {
      (function (index) {
        var choice = choices[index];
        /* 新格式的选项自己带 key；旧格式和 C# 发来的没有，按序号补一个。
           它和便签左上角圈里那个字母是同一个东西。 */
        var choiceKey = choice.key || choiceKeyLabel(index);
        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'choice-button';
        button.setAttribute('data-choice-key', choiceKey);
        button.style.animationDelay = (index * 80) + 'ms';

        var key = document.createElement('span');
        key.className = 'choice-key';
        key.textContent = choiceKeyLabel(index);
        button.appendChild(key);

        var words = buildChoiceWords(choice.label || '');
        words.insertAdjacentHTML('beforeend', UNDER_SVG);      // 那道线和字一样宽，所以放在字的那一块里
        button.appendChild(words);
        if (words.firstChild.className === 'say') { button.classList.add('says'); }      // 话的前面挂着「，要给它让出位置

        button.addEventListener('click', function (event) {
          event.stopPropagation();
          finishChoice(choiceKey, false);
        });

        /* 鼠标悬停和键盘焦点是同一件事：她看的是"你停在哪一项上"。 */
        button.addEventListener('mouseenter', function () { setChoiceHover(choiceKey); });
        button.addEventListener('mouseleave', function () { setChoiceHover(null); });
        button.addEventListener('focus', function () { setChoiceHover(choiceKey); });
        button.addEventListener('blur', function () { setChoiceHover(null); });

        dom.choiceLayer.appendChild(button);
      })(i);
    }

    /* 尾巴尖只在这个节点有沉默计时的时候出现 —— 没有计时就没有东西可提示。 */
    var tail = null;
    if (step.silence && step.silence.ms) {
      tail = document.createElement('div');
      tail.className = 'choice-tail';
      tail.innerHTML = TAIL_SVG;
      dom.choiceLayer.appendChild(tail);
    }

    startTracking(step, tail);
    updateHud();
  }

  /**
   * 这个节点结束了：玩家点了某一项（key），或者一直没选（timedOut）。
   * 点击、按键、沉默超时三条路都走这里。
   */
  function finishChoice(key, timedOut) {
    if (!track) { return; }

    if (!timedOut) { accrueChoiceTime(); }
    commitStay();
    track.trace.push({ t: Math.round(track.active), e: timedOut ? 'timeout' : 'pick', k: key || '' });

    var step = track.step;
    var input = {
      key: key,
      timedOut: timedOut,
      elapsedMs: Math.round(track.active),
      switches: Math.max(0, track.stays.length - 1),
      dwell: track.dwell,
      stays: track.stays,
      trace: track.trace
    };

    stopTracking();

    var choices = step.choices || [];
    var index = -1;
    for (var i = 0; i < choices.length; i++) {
      if ((choices[i].key || choiceKeyLabel(i)) === key) { index = i; }
    }
    var choice = index >= 0 ? choices[index] : null;

    /* 便签的收场：选了的那张被红笔圈起来，其余的被橡皮擦掉；一直没选，就全被擦掉。 */
    dom.choiceLayer.classList.add('done');
    var slips = dom.choiceLayer.querySelectorAll('.choice-button');
    for (var s = 0; s < slips.length; s++) {
      var mine = !timedOut && slips[s].getAttribute('data-choice-key') === key;
      slips[s].classList.remove('hover');
      slips[s].classList.add(mine ? 'picked' : 'gone');
      slips[s].insertAdjacentHTML('beforeend', mine ? RING_SVG : CRUMBS_SVG);
    }

    logPush({
      kind: 'pick',
      key: timedOut ? '' : key,
      options: choices.map(function (option, at) { return { key: option.key || choiceKeyLabel(at), label: option.label || '' }; })
    });

    /* index / next / label 是旧协议的三个字段，照旧发；后面的是这一版加的。
       沉默超时时 index 是 -1，C# 那边要按 timedOut 处理。 */
    send('choice.selected', {
      index: index,
      next: (choice && choice.next) || '',
      label: (choice && choice.label) || '',
      nodeId: step.nodeId || '',
      key: key || '',
      timedOut: timedOut,
      elapsedMs: input.elapsedMs,
      switches: input.switches,
      dwell: input.dwell,
      trace: input.trace
    });

    /* 让人看清这一下再往下走（快进时不等）。 */
    window.clearTimeout(state.choiceTimer);
    state.choiceTimer = window.setTimeout(function () {
      state.choiceTimer = null;
      clearChoices();

      if (state.mode !== 'standalone') { return; }

      if (state.engine && step.nodeId) {
        goTo(state.engine.resolveChoice(step, input).next);
      } else if (choice) {
        goTo(choice.next);
      }
    }, state.fast ? 140 : 640);
  }

  /** 把便签收掉，纸条升回来。 */
  function clearChoices() {
    dom.choiceLayer.className = '';
    dom.choiceLayer.innerHTML = '';
    dom.dialogueLayer.classList.remove('hidden');
  }

  function hideChoices() {
    stopTracking();
    window.clearTimeout(state.choiceTimer);
    state.choiceTimer = null;
    clearChoices();
  }

  /* ============================================================
     结局
     ============================================================ */

  function showEnding(step) {
    stopTyping();
    state.typing = false;
    cancelAuto();
    hideChoices();

    dom.endingTitle.textContent = step.endingTitle || 'End';
    if (window.FxText) { FxText.set(dom.endingMessage, step.endingMessage || ''); } else { dom.endingMessage.textContent = step.endingMessage || ''; }
    dom.endingLayer.classList.remove('hidden');
    document.body.classList.add('at-ending');      // 纸条缩下去、场景条和日历让开，画面上只留结局卡

    /* 卡片顶上那根柱子：三道刻痕一直在，第四道只有《空房子》才刻下去。 */
    if (dom.endingOrnament) {
      dom.endingOrnament.classList.toggle('has-fourth', step.endingKey === 'D');
    }

    /* 结局页上的提示**必须换掉** —— 原来这里一直写着"点击 / 空格 继续"，
       而那时候点击是不推进的（advance() 见到结局层就直接返回），
       等于屏幕上写着一件做不到的事。 */
    setHint('按 Esc 先收起这张卡');

    updateHud();
  }

  function hideEnding() {
    dom.endingLayer.classList.add('hidden');
    document.body.classList.remove('at-ending');
    setHint(HINT_DIALOGUE);
  }

  function restart() {
    hideEnding();
    send('ending.restart', {});

    if (state.webDriven) { beginFromHost({}); }
    else if (state.mode === 'standalone') {
      startStory();
    }
  }

  /* ============================================================
     章标题 / 场景标题 / 第几天 / 时段
     ============================================================ */

  /** 路过一个 marker 步（standalone）。 */
  function showMarker(step) {
    if (typeof step.day === 'number') {
      setDay(step.day);
    }

    /* 章标题：正中出来一下。紧跟着的场景标题进左上角的场景条。 */
    if (step.chapter) {
      state.pendingChapter = step.markerTitle || '';
      return;
    }

    if (state.pendingChapter) {
      showChapterBanner(state.pendingChapter);
      state.pendingChapter = '';
    }

    setPlace(step.markerTitle, step.when);
  }

  /** 场景标题自带编号（"1-1　被打开的箱子"），那是给开发者看的坐标，玩家不需要。全角空格也一起去掉。 */
  function sceneName(title) {
    return (title || '').replace(/^\d+[A-Z]?-\d+[\s\u3000]+/, '');
  }

  /**
   * 左上角的场景条：现在在哪、什么时候。换场时先收回去再出来。
   * bridge 模式下 C# 只发一个 title（marker.show），走的也是这里。
   */
  function setPlace(title, when) {
    var name = sceneName(title);
    if (!name) { return; }

    state.place = { title: name, when: when || '' };
    logPush({ kind: 'day', day: state.day, title: name, when: when || '' });

    dom.place.classList.add('hidden');
    window.clearTimeout(state.placeTimer);
    state.placeTimer = window.setTimeout(function () {
      dom.place.textContent = name;
      if (when) {
        var small = document.createElement('small');
        small.textContent = when;
        dom.place.appendChild(small);
      }
      dom.place.classList.remove('hidden');
    }, 260);
  }

  /** 章名（"第二章：规矩"）：画面正中出来一下，过一会儿自己收掉。 */
  function showChapterBanner(title) {
    if (!title) { return; }

    dom.chapterBanner.textContent = title;
    dom.chapterBanner.classList.add('show');

    window.clearTimeout(state.bannerTimer);
    state.bannerTimer = window.setTimeout(function () {
      dom.chapterBanner.classList.remove('show');
    }, 2600);
  }

  /** 右上角的日历：试住第几天。0 = 不显示（尾声那几场，或者数据里没有天数）。换了一天，那一页撕掉重来。 */
  function setDay(day) {
    var changed = (day || 0) !== state.day;
    state.day = day || 0;

    dom.calendarNum.textContent = state.day || '';
    dom.calendar.classList.toggle('hidden', !state.day);

    if (changed && state.day) {
      dom.calendar.classList.remove('turn');
      void dom.calendar.offsetWidth;      // 让动画能重播
      dom.calendar.classList.add('turn');
    }
  }

  function applyBackground(background) {
    if (!background) { return; }
    state.background = background;

    if (!state.previewBackdrop) { return; }

    for (var i = 0; i < BACKDROP_CLASSES.length; i++) {
      dom.backdrop.classList.remove(BACKDROP_CLASSES[i]);
    }
    dom.backdrop.classList.add(BACKGROUND_CLASS[background] || 'backdrop-day');
  }

  /* ============================================================
     推进 / 交互
     ============================================================ */

  function advance() {
    if (state.overlay || state.inSettings) { return; }

    // 打字中点击 → 先补全文字（VN 惯例）
    if (state.typing) {
      completeTyping();
      return;
    }

    if (!dom.endingLayer.classList.contains('hidden')) { return; }
    if (dom.choiceLayer.classList.contains('show')) { return; }

    send('dialogue.advance', { stepId: state.currentId });

    // bridge 模式下由 C# 决定下一步；standalone 模式自己走
    if (state.mode === 'standalone') {
      var step = state.currentStep;
      if (!step || step.type === 'end') { return; }
      goTo(step.next);
    }
  }

  function scheduleAuto() {
    cancelAuto();
    if (!state.auto) { return; }

    var textLength = state.fullText ? state.fullText.length : 0;
    var wait = Math.max(state.settings.autoDelay + textLength * 55, state.walkUntil - performance.now());
    state.autoTimer = window.setTimeout(function () {
      if (state.auto && !state.inSettings && !state.overlay) { advance(); }
    }, wait);
  }

  function cancelAuto() {
    if (state.autoTimer !== null) {
      window.clearTimeout(state.autoTimer);
      state.autoTimer = null;
    }
  }

  function toggleAuto() {
    state.auto = !state.auto;
    if (state.auto && !state.typing) { scheduleAuto(); }
    if (!state.auto) { cancelAuto(); }
    setControlActive('auto', state.auto);
    showToast(state.auto ? '自动播放：开' : '自动播放：关');
  }

  function toggleFast() {
    state.fast = !state.fast;
    if (state.fast) { MiaoSound.reset(state); }
    else if (state.currentStep) { MiaoSound.enter(state, state.currentStep, true); }
    setControlActive('fast', state.fast);
    showToast(state.fast ? '快进：开（文字瞬间显示）' : '快进：关');
  }

  function toggleHidden() {
    state.hidden = !state.hidden;
    document.body.classList.toggle('ui-hidden', state.hidden);
    setControlActive('hide', state.hidden);
    send(state.hidden ? 'ui.hide' : 'ui.show', {});
  }

  function toggleTheme() {
    var next = THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length];
    state.theme = next;
    applyTheme(next);
    showToast('主题：' + (THEME_LABELS[next] || next));
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
  }

  function toggleBackdrop() {
    state.previewBackdrop = !state.previewBackdrop;
    dom.backdrop.classList.toggle('hidden', !state.previewBackdrop);
    setControlActive('backdrop', state.previewBackdrop);

    if (state.previewBackdrop) { applyBackground(state.background); }

    showToast(state.previewBackdrop
      ? '背景预览：开（模拟 Unity 的 World 场景）'
      : '背景预览：关（此时整页透明，接进 Unity 后 Live2D 会从这里透上来）');
  }

  // 参考层单独开关，这样想拍干净设计稿时不用连背景一起关掉
  function toggleGuides() {
    state.showGuides = !state.showGuides;
    dom.characterSlot.classList.toggle('hidden', !state.showGuides);
    setControlActive('guides', state.showGuides);
    showToast(state.showGuides
      ? '参考层：开（角色站位框 + 面部安全线）'
      : '参考层：关（干净画面，适合截图评审）');
  }

  function toggleHud() {
    state.hud = !state.hud;
    dom.hud.classList.toggle('hidden', !state.hud);
    document.body.classList.toggle('dev', state.hud);      // 开发用的那几个开关跟着 HUD 一起出现
    setControlActive('hud', state.hud);
    updateHud();
  }

  /** 索引贴和开发开关上"开着"的样子。同一个动作可能两处都有按钮，所以整页找。 */
  function setControlActive(action, active) {
    var buttons = document.querySelectorAll('button[data-action="' + action + '"]');
    for (var i = 0; i < buttons.length; i++) { buttons[i].classList.toggle('active', !!active); }
  }

  /**
   * 以前这是右下角那行常驻的操作提示。正式界面里没有它了，这里只把"现在是哪一档"记下来（开发 HUD 还看）。
   * 留着这个函数，是因为对话 / 选项 / 结局三处都在调它。
   */
  function setHint(text) {
    state.hint = text;
  }

  /** 临时贴出来的一张小条（「自动播放：开」这类），两秒多之后自己收掉。 */
  function showToast(message) {
    dom.hint.textContent = message;
    dom.hint.classList.add('show');

    window.clearTimeout(state.toastTimer);
    state.toastTimer = window.setTimeout(function () {
      dom.hint.classList.remove('show');
    }, 2200);
  }

  /** 点了索引贴或开发开关上的某一个。 */
  function runAction(action) {
    switch (action) {
      case 'auto':     toggleAuto(); break;
      case 'fast':     toggleFast(); break;
      case 'hide':     closeOverlay(); toggleHidden(); break;
      case 'log':      if (state.overlay === 'log') { closeOverlay(); } else { openLog(); } break;
      case 'paper':    if (state.overlay === 'paper') { closeOverlay(); } else { openPaper(); } break;
      case 'book':     if (state.overlay === 'book') { closeOverlay(); } else { openBook(); } break;
      case 'settings': openSettings(); break;
      case 'theme':    toggleTheme(); break;
      case 'backdrop': toggleBackdrop(); break;
      case 'guides':   toggleGuides(); break;
      case 'hud':      toggleHud(); break;
      case 'menu':     leaveToMenu(); break;      // 开发用：直接回主菜单场景。正式的入口在记录页里
    }
  }

  /* ============================================================
     盖在游戏上的两页：回看、记录
     ------------------------------------------------------------
     同一时间只开一页（state.overlay）。开着的时候剧情停着：
     advance() 不走、选项的计时暂停（choicePaused）、自动播放先关掉，关上再恢复。
     ============================================================ */

  function pauseForOverlay() {
    state.autoPausedByOverlay = state.auto;
    if (state.auto) {
      state.auto = false;
      cancelAuto();
      setControlActive('auto', false);
    }
  }

  function closeOverlay() {
    if (!state.overlay) { return; }

    state.overlay = '';
    document.body.classList.remove('paging');
    document.body.classList.remove('reading');
    window.clearTimeout(state.book.wait);
    state.book.pending = null;

    dom.log.classList.add('hidden');
    dom.paper.classList.add('hidden');
    dom.book.classList.add('hidden');
    dom.bookAsk.classList.add('hidden');
    dom.dialogueLayer.classList.remove('low');
    setControlActive('log', false);
    setControlActive('paper', false);
    setControlActive('book', false);

    /* 是这一页把自动播放停掉的，才恢复 —— 玩家自己关掉的不动。 */
    if (state.autoPausedByOverlay && !state.auto) {
      state.auto = true;
      setControlActive('auto', true);
      if (!state.typing) { scheduleAuto(); }
    }
    state.autoPausedByOverlay = false;
  }

  /** 回看或记录开着时的键盘。 */
  function overlayKey(event) {
    if (event.key === 'Escape') {
      if (!dom.bookAsk.classList.contains('hidden')) { answerAsk(false); } else { closeOverlay(); }
      event.preventDefault();
      return;
    }

    if (state.overlay === 'log') {
      var page = dom.logScroll.clientHeight - 124;
      var by = { ArrowUp: -124, ArrowDown: 124, PageUp: -page, PageDown: page }[event.key];
      if (by) { dom.logScroll.scrollTop += by; event.preventDefault(); }
      if (event.key === 'l' || event.key === 'L') { closeOverlay(); }
      return;
    }

    if (state.overlay === 'paper') {
      if (event.key === 'ArrowLeft') { turnPaper(-1); event.preventDefault(); }
      if (event.key === 'ArrowRight') { turnPaper(1); event.preventDefault(); }
      var paperPage = dom.paperBody.clientHeight - 120;
      var paperBy = { ArrowUp: -120, ArrowDown: 120, PageUp: -paperPage, PageDown: paperPage }[event.key];
      if (paperBy) { dom.paperBody.scrollTop += paperBy; event.preventDefault(); }
      if (event.key === 'n' || event.key === 'N') { closeOverlay(); }
      return;
    }

    if (state.overlay === 'book' && dom.bookAsk.classList.contains('hidden')) {
      if (event.key === 'ArrowLeft') { turnBook(1); event.preventDefault(); }
      if (event.key === 'ArrowRight') { turnBook(-1); event.preventDefault(); }
    }
  }

  /* ---------------- 回看 ---------------- */

  /** 往回看里记一条。kind：line 一句话 / day 换场 / pick 一次选择。 */
  function logPush(entry) {
    /* 读档后落在一句话上，会把同一句再记一次；紧挨着的两条一模一样就不重复记。 */
    var last = state.log[state.log.length - 1];
    if (last && entry.kind === 'line' && last.kind === 'line' && last.who === entry.who && last.text === entry.text) { return; }

    state.log.push(entry);
    if (state.log.length > LOG_MAX) { state.log.shift(); }
    if (state.overlay === 'log') { renderLog(); }
  }

  function openLog() {
    if (state.overlay === 'log' || state.inSettings) { return; }

    closeOverlay();
    pauseForOverlay();
    state.overlay = 'log';

    renderLog();
    document.body.classList.add('paging');
    dom.log.classList.remove('hidden');
    setControlActive('log', true);
  }

  function logRow(kind, who, whoClass) {
    var row = document.createElement('div');
    row.className = 'log-row ' + kind;

    if (who) {
      var name = document.createElement('div');
      name.className = 'who' + (whoClass || '');
      name.textContent = who;
      row.appendChild(name);
    }

    var say = document.createElement('div');
    say.className = 'say';
    row.appendChild(say);
    dom.logLines.appendChild(row);
    return say;
  }

  function renderLog() {
    dom.logLines.innerHTML = '';
    dom.logEmpty.classList.toggle('hidden', state.log.length > 0);

    state.log.forEach(function (entry) {
      if (entry.kind === 'line') {
        var say = logRow(speakerClass(entry.who), entry.who, entry.who ? lengthClass(entry.who) : '');
        if (window.FxText) { FxText.set(say, entry.text); } else { say.textContent = entry.text; }
        return;
      }

      if (entry.kind === 'day') {
        var scene = logRow('day', '', '');
        scene.textContent = entry.title + (entry.when ? '\u3000' + entry.when : '');
        if (entry.day) {
          var chip = document.createElement('div');
          chip.className = 'chip';
          chip.textContent = '第 ' + entry.day + ' 天';
          scene.parentNode.insertBefore(chip, scene);
        }
        return;
      }

      /* 一次选择：选了的那条被红笔圈着，没选的是擦掉以后剩下的印子。一直没选，就都是印子。 */
      entry.options.forEach(function (option) {
        var picked = option.key === entry.key;
        var words = logRow(picked ? 'pick' : 'ghost', option.key, '');
        words.textContent = option.label.replace(/“/g, '「').replace(/”/g, '」').replace(/\{[^|{}]*\|/g, '').replace(/\}/g, '');
        if (picked) {
          words.parentNode.insertAdjacentHTML('afterbegin', RING_SVG.replace('class="choice-ring" width="88" height="84"', 'class="ring" width="62" height="58"').replace('stroke-width="6"', 'stroke-width="7"'));
        }
      });
    });

    dom.logScroll.scrollTop = dom.logScroll.scrollHeight;
  }

  /* ---------------- 日报：小区印的一张报纸 ---------------- */

  /** 剧本里一共有哪几期（story.papers，由【日报】编出来）。 */
  function paperList() {
    return (state.story && state.story.papers) || [];
  }

  function markPaperFresh(fresh) {
    var button = dom.tabs.querySelector('button[data-action="paper"]');
    if (button) { button.classList.toggle('fresh', !!fresh); }
  }

  /** 剧情走到带着报纸的那一句：这一期送到了。索引贴上亮一个红点，看不看随玩家。 */
  function deliverPaper(index) {
    if (index <= state.paper.got || !paperList()[index]) { return; }
    state.paper.got = index;
    document.body.classList.add('has-paper');
    markPaperFresh(true);
  }

  /** 从头开始、?goto=、读档：这一步之前送到过的几期都算已经在鞋柜上了，不再亮红点。 */
  function resetPaper(target) {
    var steps = state.story ? state.story.steps : [];
    var until = state.indexById[target] || 0;
    var got = -1;

    for (var i = 0; i < until && i < steps.length; i++) {
      if (typeof steps[i].paper === 'number' && steps[i].paper > got) { got = steps[i].paper; }
    }

    state.paper.got = got;
    state.paper.at = Math.max(got, 0);
    document.body.classList.toggle('has-paper', got >= 0);
    markPaperFresh(false);
  }

  function openPaper() {
    if (state.overlay === 'paper' || state.inSettings || state.paper.got < 0) { return; }

    closeOverlay();
    pauseForOverlay();
    state.overlay = 'paper';
    state.paper.at = state.paper.got;

    markPaperFresh(false);
    renderPaper();
    document.body.classList.add('paging');
    document.body.classList.add('reading');
    dom.paper.classList.remove('hidden');
    setControlActive('paper', true);
  }

  /** 翻到上一期 / 下一期（只能翻到已经送到的）。 */
  function turnPaper(by) {
    var at = state.paper.at + by;
    if (at < 0 || at > state.paper.got) { return; }
    state.paper.at = at;
    renderPaper();
  }

  function renderPaper() {
    var issue = paperList()[state.paper.at];
    dom.paperItems.innerHTML = '';
    if (!issue) { return; }

    dom.paperDay.textContent = issue.day ? '第 ' + issue.day + ' 天' : '';

    /* 第一条是头条，通栏；其余的排成两栏。 */
    issue.items.forEach(function (item, index) {
      var box = document.createElement('div');
      box.className = 'paper-item' + (index === 0 ? ' lead' : '');

      var column = document.createElement('small');
      column.textContent = item.column;
      var title = document.createElement('h3');
      title.textContent = item.title;
      box.appendChild(column);
      box.appendChild(title);

      /* 正文里的「／」是分段：一方的说法一段。 */
      item.body.split('／').forEach(function (part) {
        var body = document.createElement('p');
        if (window.FxText) { FxText.set(body, part.trim()); } else { body.textContent = part.trim(); }
        box.appendChild(body);
      });
      dom.paperItems.appendChild(box);
    });

    dom.paperNo.textContent = (state.paper.at + 1) + ' / ' + (state.paper.got + 1);
    dom.paperOlder.disabled = state.paper.at <= 0;
    dom.paperNewer.disabled = state.paper.at >= state.paper.got;
    dom.paperBody.scrollTop = 0;
  }

  /* ---------------- 记录：翻开的笔记本 ---------------- */

  function openBook() {
    if (state.overlay === 'book' || state.inSettings) { return; }

    /* 从回看直接点过来的：回看那一页要先收干净再截图，不然照片上是半张回看页。 */
    var settle = state.overlay === 'log' ? 380 : 0;

    closeOverlay();
    pauseForOverlay();
    state.overlay = 'book';
    state.book.page = 0;
    state.book.now = '';

    /* 先请 C# 把现在的画面截下来（本子一翻开就盖住画面了），截好了再翻开。
       它一直不回（没有剧情在跑、桥接断了），0.7 秒后也照样翻开，只是「现在」那张照片是空的。 */
    if (VNBridge.hasHost() && state.webDriven) {
      state.book.wait = window.setTimeout(function () {
        send('save.peek', {});
        send('save.list', {});
        state.book.wait = window.setTimeout(function () { showBook(''); }, 700);
      }, settle);
    } else {
      showBook('');
    }
  }

  function showBook(image) {
    if (state.overlay !== 'book') { return; }

    window.clearTimeout(state.book.wait);
    if (image) { state.book.now = image; }

    document.body.classList.add('paging');
    dom.book.classList.remove('hidden');
    dom.dialogueLayer.classList.add('low');
    setControlActive('book', true);
    renderBook();
  }

  function bookPages() {
    return Math.max(1, Math.ceil(state.book.slots.length / SLOTS_PER_PAGE));
  }

  /** step = 1 往前翻更早的，-1 翻回来。 */
  function turnBook(step) {
    var next = state.book.page + step;
    if (next < 0 || next >= bookPages()) { return; }
    state.book.page = next;
    renderBook();
  }

  function renderBook() {
    if (state.overlay !== 'book') { return; }

    var slots = state.book.slots;
    var pages = bookPages();
    state.book.page = Math.max(0, Math.min(pages - 1, state.book.page));

    dom.bookEntries.innerHTML = '';

    for (var i = 0; i < SLOTS_PER_PAGE; i++) {
      var index = state.book.page * SLOTS_PER_PAGE + i;
      var slot = slots[index];
      if (!slot) { continue; }

      var entry = document.createElement('div');
      entry.className = 'book-entry ' + (i === 0 ? 'one' : 'two');
      entry.setAttribute('data-id', slot.id);

      var photo = document.createElement('div');
      photo.className = 'book-photo';
      if (slot.image) {
        var picture = document.createElement('img');
        picture.alt = '';
        picture.src = slot.image;
        photo.appendChild(picture);
      } else {
        photo.insertAdjacentHTML('beforeend', '<div class="blank"></div>');
      }
      entry.appendChild(photo);

      /* 标注：第几条、哪一场、第几天、什么时候记的。存档里没有场景名的（评审用的假存档），按步骤现找。 */
      var savedId = slot.stepId || '';
      var sameStory = !state.webDriven || (savedId.indexOf('miao:') === 0) === (state.story.storyId === 'miao');
      var localId = sameStory ? savedId.replace(/^miao:/, '') : '';
      var title = slot.title || (localId && lastBefore(localId, function (step) { return step.type === 'marker' && !step.chapter && step.markerTitle; }));
      var day = lookup(localId) ? dayAt(localId) : 0;

      var note = document.createElement('div');
      note.className = 'note';
      var number = document.createElement('b');
      number.textContent = String(index + 1);
      note.appendChild(number);
      note.appendChild(document.createTextNode(sceneName(title) || slot.stepId || ''));
      [day ? '第 ' + day + ' 天' : '', slot.time || ''].forEach(function (text) {
        if (!text) { return; }
        var small = document.createElement('small');
        small.textContent = text;
        note.appendChild(small);
      });
      entry.appendChild(note);

      entry.insertAdjacentHTML('beforeend',
        '<div class="acts"><button type="button" class="book-act strong" data-do="load">回到这里</button>' +
        '<button type="button" class="book-act" data-do="erase">擦掉</button></div>');

      dom.bookEntries.appendChild(entry);
    }

    dom.bookEmpty.classList.toggle('hidden', slots.length > 0);
    dom.bookPageNo.textContent = slots.length ? (state.book.page + 1) + ' / ' + pages : '';
    dom.book.querySelector('.book-corner.older').classList.toggle('hidden', state.book.page >= pages - 1);
    dom.book.querySelector('.book-corner.newer').classList.toggle('hidden', state.book.page <= 0);

    /* 右页：现在。 */
    if (state.book.now) { dom.bookNowImg.src = state.book.now; }
    dom.bookNowImg.style.visibility = state.book.now ? 'visible' : 'hidden';

    dom.bookNowCap.textContent = '';
    var where = document.createElement('b');
    where.textContent = state.place.title || '';
    dom.bookNowCap.appendChild(where);
    var whenText = [state.day ? '第 ' + state.day + ' 天' : '', state.place.when].filter(Boolean).join('\u3000');
    if (whenText) {
      var when = document.createElement('span');
      when.className = 'pencil';
      when.textContent = whenText;
      dom.bookNowCap.appendChild(when);
    }

    /* 结局卡上、或者还没有剧情在跑的时候，没有东西可记。 */
    dom.bookWrite.disabled = !state.currentId || !dom.endingLayer.classList.contains('hidden');
  }

  /** 压在本子上的那张确认便签。yes 是点了左边那个之后要做的事。 */
  function askInBook(text, sub, yesLabel, yes) {
    dom.bookAskText.textContent = text;
    dom.bookAskSub.textContent = sub;
    dom.bookAskYes.textContent = yesLabel;
    state.book.pending = yes;
    dom.bookAsk.classList.remove('hidden');
  }

  function answerAsk(agreed) {
    var pending = state.book.pending;
    state.book.pending = null;
    dom.bookAsk.classList.add('hidden');
    if (agreed && pending) { pending(); }
  }

  function slotById(id) {
    for (var i = 0; i < state.book.slots.length; i++) {
      if (state.book.slots[i].id === id) { return state.book.slots[i]; }
    }
    return null;
  }

  /** 记录页上点了什么（data-do）。 */
  function bookAction(action, target) {
    var entry = target.closest('.book-entry');
    var slot = entry ? slotById(entry.getAttribute('data-id')) : null;
    var hosted = VNBridge.hasHost() && state.webDriven;

    switch (action) {
      case 'close': closeOverlay(); break;
      case 'older': turnBook(1); break;
      case 'newer': turnBook(-1); break;
      case 'yes':   answerAsk(true); break;
      case 'no':    answerAsk(false); break;

      case 'write':
        if (hosted) {
          send('save.request', {});      // 结果由 C# 回 save.done，清单回 save.slots
        } else {
          /* 浏览器里没有 Unity：只在这一页的内存里记一条，没有照片，刷新就没了。 */
          state.book.slots.unshift({ id: 'local' + Date.now(), stepId: state.currentId, engine: state.engine ? JSON.stringify(state.engine.state) : null, title: state.place.title, time: '', image: '' });
          state.book.slots.length = Math.min(state.book.slots.length, state.book.max);
          state.book.page = 0;
          renderBook();
          showToast('记下来了。');
        }
        break;

      case 'load':
        if (!slot) { break; }
        askInBook('回到「' + (sceneName(slot.title) || '这里') + '」？', '现在这里没记下来的话，回去就没有了。', '回去', function () {
          if (hosted) { send('save.load', { id: slot.id }); } else { loadLocal(slot); }
        });
        break;

      case 'erase':
        if (!slot) { break; }
        askInBook('擦掉这一条？', '擦掉就找不回来了。', '擦掉', function () {
          if (hosted) {
            send('save.delete', { id: slot.id });
          } else {
            state.book.slots.splice(state.book.slots.indexOf(slot), 1);
            renderBook();
          }
        });
        break;

      case 'leave':
        askInBook('合上本子，回到桌面？', '现在这里没记下来的话，回去就没有了。', '回桌面', function () {
          closeOverlay();
          leaveToMenu();
        });
        break;
    }
  }

  /** 浏览器里（没有 Unity）读一条存档：恢复剧情位置和选择记录。 */
  function loadLocal(slot) {
    if (!lookup(slot.stepId)) { return; }

    resetForLoad();
    if (state.engine) { state.engine.load(slot.engine ? JSON.parse(slot.engine) : {}); }
    state.expression = lastBefore(slot.stepId, function (step) { return step.expression; }) || 'neutral';
    setDay(dayAt(slot.stepId));
    resetPaper(slot.stepId);
    placeBefore(slot.stepId);
    restoreStep(slot.stepId);
  }

  // 读档时直接还原景别，别把刚才的踉跄、闪光等再演一次。
  function restoreStep(id) {
    state.restoring = true;
    try { goTo(id); } finally { state.restoring = false; }
  }

  function resetForLoad() {
    MiaoSound.reset(state);
    closeOverlay();
    cancelAuto();
    hideChoices();
    hideEnding();
    stopTyping();
    state.typing = false;
    state.pendingChapter = '';
    state.log = [];
  }

  /* ============================================================
     开发 HUD
     ============================================================ */

  function updateHud() {
    if (!state.hud) { return; }

    var step = state.currentStep;
    var index = state.indexById[state.currentId];

    var lines = [
      'step    : ' + (state.currentId || '—'),
      '进度    : ' + (index !== undefined ? (index + 1) : '?') + ' / ' + (state.total || '?'),
      '类型    : ' + (step ? step.type : '—'),
      '背景    : ' + state.background,
      '表情    : ' + formatExpression(step),
      '模式    : ' + state.mode,
      '主题    : ' + state.theme,
      '字体    : ' + formatFontStatus(),
      '设置    : ' + state.settings.textSpeed + 'ms/字 · 自动 ' + state.settings.autoDelay + 'ms',
      '按键    : ' + state.keyCount + ' 次，最后 ' + state.lastKey
    ];

    /* 引擎的状态：试玩调数值时主要看这几行。 */
    if (state.engine) {
      var es = state.engine.state;
      var last = es.last;

      lines.push('第几天  : ' + (state.day || '—'));
      lines.push('向量    : 距离 ' + es.d + ' / 姿态 ' + es.p);
      lines.push('犹豫    : 前期加成 ' + es.earlyBonus + ' · 后期 ' + es.lateHesitations + ' 次');
      lines.push('若现在判: 结局 ' + state.engine.ending());
      lines.push('标签    : ' + (Object.keys(es.tags).join('、') || '（无）'));

      if (last) {
        lines.push('上个节点: ' + last.nodeId + ' → ' + (last.timedOut ? '沉默' : last.key) +
          ' · ' + (last.elapsedMs / 1000).toFixed(1) + ' 秒 · 切换 ' + last.switches +
          (last.hesitated ? ' · 犹豫' : ''));
      }
    }

    if (track) {
      lines.push('本节点  : ' + (track.active / 1000).toFixed(1) + ' 秒 · 停在 ' +
        (track.hover || '—') + ' · 停留 ' + (track.stays.join('→') || '—'));
    }

    var stageNote = step && step.stageNote ? step.stageNote : '';
    if (stageNote) {
      lines.push('演出提示:');
      stageNote.split('\n').forEach(function (line) { lines.push('  ' + line); });
    }

    dom.hud.textContent = lines.join('\n');
  }

  function formatExpression(step) {
    if (!step || !step.expression) { return '（无）'; }
    var name = EXPRESSION_NAMES[step.expression];
    return step.expression + (name ? '（' + name + '）' : '');
  }

  function formatFontStatus() {
    if (state.fontLoaded === null) { return '检测中…'; }
    return state.fontLoaded
      ? 'ChillRoundF 已加载'
      : '未加载 → 正在用系统字体（评排版时务必注意）';
  }

  /**
   * 检测工程里的 ChillRoundF 是否真的加载成功。
   * file:// 下浏览器通常以 CORS 拒绝跨目录字体文件，会静默退回系统字体 ——
   * 那样你评的就不是游戏真实字体，所以这件事必须在 HUD 里显式暴露出来。
   */
  function detectFont() {
    if (!document.fonts || !document.fonts.ready) {
      state.fontLoaded = false;
      updateHud();
      return;
    }

    document.fonts.ready.then(function () {
      try {
        state.fontLoaded = document.fonts.check('30px "ChillRoundF"');
      } catch (error) {
        state.fontLoaded = false;
      }

      if (!state.fontLoaded) {
        console.warn(
          '[VN] ChillRoundF 没有加载成功，当前中文是系统字体渲染的，评排版时请记得这一点。\n' +
          '最常见原因是 file:// 下浏览器以 CORS 拒绝了跨目录字体文件。两种解法：\n' +
          '  1) 在 WebUI 目录起静态服务后访问 http://localhost:8000 —— 相对路径即可生效；\n' +
          '  2) 把 ChillRoundF.ttf 复制到 WebUI/fonts/，并把 style.css 里 @font-face 的\n' +
          '     src 改成 url("fonts/ChillRoundF.ttf")。'
        );
      }

      updateHud();
    });
  }

  /* ============================================================
     桥接：与 C# 的通信
     ------------------------------------------------------------
     信封格式、版本号、四种发送方式、宿主探测 —— 这些都是**协议**，不是本页的
     界面逻辑，所以它们住在共用的 WebUI/bridge.js 里；主菜单界面用的是同一个文件。

     不在这里各写一份的理由：复制一定会漂移，而漂移的表现是
     "设置页能存、游戏页读不到"这种极难查的问题。
     ============================================================ */

  /** 发送一个信封。实现在 bridge.js。 */
  function send(type, payload) {
    VNBridge.send(type, payload);
  }

  /* ============================================================
     设置（茶杯那一页，settings/settings.js）
     ------------------------------------------------------------
     和桌面主菜单用的是同一页。打开时告诉 Unity（desk.mode）：MainRoom 里的 DeskMenu
     把镜头推到客厅矮桌上的茶杯跟前、让立绘让开；关上（应用或取消）再退回来。
     开着的时候剧情停着：不推进、选项的计时暂停、自动和快进先关掉。
     ============================================================ */
  function openSettings() {
    if (!window.DeskSettings || state.inSettings) { return; }

    closeOverlay();

    state.inSettings = true;
    if (state.auto) { toggleAuto(); }
    if (state.fast) { toggleFast(); }

    document.body.classList.add('in-settings');
    send('desk.mode', { mode: 'settings', held: '' });
    DeskSettings.open();
  }

  if (window.DeskSettings) {
    DeskSettings.onClose = function () {
      MiaoSound.refresh();
      send('desk.mode', { mode: 'desk', held: '' });
      document.body.classList.remove('in-settings');

      /* 晚一拍再算"关上了"：关它的那一下回车 / Esc 还在往下传，
         马上放开的话，这一页会把同一下按键当成"翻下一句"或"打开暂停菜单"。 */
      window.setTimeout(function () { state.inSettings = false; }, 120);
    };
  }

  /**
   * 收到 C# 的消息。由 VNBridge.subscribe 调用，签名 (type, payload, message)。
   *
   * "收到之后本页该怎么表现"（比如切成 bridge 模式）留在这里而不是 bridge.js ——
   * bridge.js 只负责"有没有收到"，怎么反应是页面自己的事。
   */
  /**
   * C# 说"从这里开始，你来走"（WebStoryDriver.cs 发的 story.start）。
   * 新剧本的分支、向量、犹豫判定都在本页的引擎里，所以在 Unity 里也是本页自己遍历剧本，
   * 和浏览器里一样；C# 只负责立绘和存档，靠本页每走一步报一次 story.at。
   */
  var hostLoad = 0;
  function beginFromHost(payload) {
    state.webDriven = true;
    document.body.classList.add('room-host');
    state.mode = 'standalone';
    updateHud();

    /* 这也是读档的入口：记录页点「回到这里」，C# 回的同样是 story.start。 */
    resetForLoad();
    var token = ++hostLoad;
    var saved = payload && payload.stepId || '';
    var legacy = saved && saved.indexOf('miao:') !== 0;
    var id = saved.replace(/^miao:/, '');
    (legacy ? loadLegacy() : loadStory()).then(function (story) {
      if (token !== hostLoad) { return; }
      if (!story || !story.steps || !story.steps.length) { showToast('没有可用的剧本数据'); return; }

      prepareStory(story);
      if (state.engine) { state.engine.reset(); }

      if (id && !lookup(id)) { showToast('找不到这条存档对应的剧情'); return; }
      var target = id || story.steps[0].id;

      if (state.engine && payload && payload.engine) {
        try { state.engine.load(JSON.parse(payload.engine)); } catch (error) { console.warn('[VN] 存档里的引擎状态读不出来，按新的开始：', error); }
      }

      state.pendingChapter = '';
      state.expression = lastBefore(target, function (step) { return step.expression; }) || 'neutral';
      setDay(target === story.steps[0].id ? 0 : dayAt(target));

      resetPaper(target);
      placeBefore(target);
      if (id) { restoreStep(target); } else { goTo(target); }
    }).catch(function (error) { console.error(error); showToast('剧本加载失败，请检查剧本文件'); });
  }

  /** 从某一步往回找，返回第一个 pick(step) 有值的结果。 */
  function lastBefore(id, pick) {
    var steps = state.story ? state.story.steps : [];
    for (var i = state.indexById[id]; i >= 0 && i < steps.length; i--) {
      var found = pick(steps[i]);
      if (found) { return found; }
    }
    return '';
  }

  /** 告诉 C# 现在读到哪了：它据此换立绘的表情，存档时也用这一条。 */
  function reportStep(id) {
    if (!state.webDriven) { return; }

    send('story.at', {
      stepId: state.story.storyId === 'miao' ? 'miao:' + id : id,
      title: lastBefore(id, function (step) { return step.type === 'marker' && step.markerTitle; }),
      expression: state.currentStep.type === 'end' && state.story.storyId === 'miao' ? 'hidden' : state.expression || 'neutral',
      room: state.currentStep.room || '',
      walkSeconds: state.currentStep.walkSeconds || 0,
      look: state.currentStep.look || '',
      motion: state.currentStep.motion || '',
      effect: state.currentStep.effect || '',
      gesture: state.currentStep.gesture || '',
      shot: state.currentStep.shot || '',
      instant: state.fast || MiaoStage.reduced() || !!state.restoring,
      engine: state.engine ? JSON.stringify(state.engine.state) : ''
    });
  }

  function handleBridgeMessage(type, payload) {
    if (type === 'story.start') { beginFromHost(payload); return; }

    // 一旦 C# 主动开口，就切到 bridge 模式。
    // 模式判断不该靠"页面上有没有某个宿主全局对象"来猜 ——
    // 不同插件注入的全局名各不相同（UWB 是 uwb，Vuplex 是 vuplex…），
    // 猜错了会让 JS 和 C# 同时遍历剧情，两边各走各的、互相打架。
    // 正确的判据是"谁在驱动剧情"，而 C# 发来第一条消息就说明答案是它。
    if (state.mode !== 'bridge' && !state.webDriven) {
      state.mode = 'bridge';
      console.log('[VN] 收到 C# 消息，切换到 bridge 模式（剧情改由 C# 驱动，JS 退化为哑视图）');
      updateHud();
    }

    // 注意：不再需要在本地记一个"C# 开口了"的标记 ——
    // bridge.js 已经在收到消息时置好了 VNBridge.hostSpoken，
    // 上面 3 秒兜底那段用的就是它。同一件事记两份是 bug 的温床。
    switch (type) {
      case 'story.load':
        if (payload.story && payload.story.steps) {
          prepareStory(payload.story);
        }
        break;

      case 'marker.show':
        setPlace(payload.title || '', '');
        break;

      case 'dialogue.show': {
        // 注意：C# 侧不一定发 stepId（IDialogueView 接口只传说话人与正文），
        // 所以这里必须把 speaker / content 从 payload 直接带进 currentStep，
        // 否则 lookup 失败走兜底时文字会是 undefined，框里一片空白。
        var known = lookup(payload.stepId);

        state.currentId = payload.stepId || state.currentId;
        state.currentStep = {
          id: payload.stepId || state.currentId,
          type: payload.speaker ? 'dialogue' : 'narration',
          speaker: payload.speaker || '',
          content: payload.content || '',
          expression: payload.expression || (known ? known.expression : ''),
          background: payload.background || (known ? known.background : ''),
          stageNote: payload.stageNote || (known ? known.stageNote : '')
        };

        showDialogue(state.currentStep);
        break;
      }

      case 'choice.show':
        state.currentId = payload.stepId || state.currentId;
        /* nodeId / silenceMs 是这一版加的可选字段。C# 还没发它们的时候，
           选项照常显示、照常记录轨迹，只是没有沉默计时。 */
        state.currentStep = {
          id: payload.stepId,
          type: 'choice',
          nodeId: payload.nodeId || '',
          silence: payload.silenceMs ? { ms: payload.silenceMs } : null,
          choices: payload.choices || []
        };
        showChoices(state.currentStep);
        break;

      case 'ending.show':
        showEnding({ endingTitle: payload.title, endingMessage: payload.message });
        break;

      case 'ui.hide':
        if (!state.hidden) { toggleHidden(); }
        break;

      case 'ui.show':
        if (state.hidden) { toggleHidden(); }
        break;

      // C# 持有设置（PlayerPrefs）。本页在开机时主动发一条 settings.request 问一次，
      // 之后玩家在暂停菜单里改了设置也会再收到。
      // 收到之后**两处**都要更新：
      //   applySettings     —— 本页内部的只读镜像（打字机节奏、自动播放间隔）
      //   AnimusSettings    —— 暂停菜单里那些控件的显示值
      case 'settings.apply':
        applySettings(payload.settings || payload);
        if (window.AnimusSettings) {
          AnimusSettings.apply(payload.settings || payload);
        }
        break;

      // C# 算好的记忆序列（暂停菜单的主视图）。网页不自己算 ——
      // bridge 模式下本页根本没有剧本，只有 C# 知道走到哪了。
      case 'story.progress':
        if (window.AnimusMemory) {
          AnimusMemory.setProgress(payload);
        }
        break;

      /* 记录页（翻开的笔记本）和 C# 的往来，见 SaveSlotChannel.cs。 */
      case 'save.peeked':      // 现在的画面截好了，可以翻开本子了
        showBook(payload && payload.image);
        break;

      case 'save.slots':       // 存档清单（新的在前）
        state.book.slots = (payload && payload.slots) || [];
        state.book.max = (payload && payload.max) || 10;
        renderBook();
        break;

      case 'save.done':        // 记下来了 / 现在没有剧情在跑，记不了
        if (payload && payload.ok) { state.book.page = 0; }
        showToast(payload && payload.ok ? '记下来了。' : '现在记不了。');
        break;

      /* 喝茶的动画播完了：settings.js 自己收着，这一页不用管。 */
      case 'settings.drank':
        break;

      default:
        console.warn('[VN] 未知的桥接消息：', type);
        break;
    }
  }

  VNBridge.subscribe(handleBridgeMessage);

  /* ============================================================
     设置（只读消费）
     ------------------------------------------------------------
     本页**没有设置界面** —— 它在主菜单场景（MainMenu）里，见 WebUI/menu/。
     本页只是设置的消费者：文字速度影响打字机的出字节奏，自动播放间隔影响自动播放。
     音量与全屏跟本页完全无关（那是 C# 直接作用到 AudioListener / Screen 上的）。

     值由 C# 下发（它才是权威，存在 PlayerPrefs 里）。开机时本页发一条
     settings.request 主动问一次，之后就只在玩家改了设置时被动收到。

     存的是**物理量**（每字多少毫秒），不是滑杆刻度 —— 滑杆只存在于设置界面，
     本页只关心"每字等多久"。
     ============================================================ */

  function clampNumber(value, min, max) {
    if (value < min) { return min; }
    if (value > max) { return max; }
    return value;
  }

  /**
   * 从 C# 同步设置。字段缺失就保持原值 —— 这样以后加新设置项时，
   * 旧版 C# 发来的消息不会把新字段清成 0。
   */
  function applySettings(next) {
    if (!next) { return; }

    var s = state.settings;

    if (typeof next.textSpeed === 'number' && isFinite(next.textSpeed)) {
      s.textSpeed = clampNumber(next.textSpeed, SPEED_FAST_MS, SPEED_SLOW_MS);
    }
    if (typeof next.autoDelay === 'number' && isFinite(next.autoDelay)) {
      s.autoDelay = clampNumber(next.autoDelay, AUTO_MIN_MS, AUTO_MAX_MS);
    }
    if (typeof next.volume === 'number' && isFinite(next.volume)) {
      s.volume = clampNumber(next.volume, 0, 1);
    }
    if (typeof next.fullscreen === 'boolean') {
      s.fullscreen = next.fullscreen;
    }
    /* 文字特效的强度（设置页里的「文字特效」）：off 不动、soft 减半、full 原样。 */
    if (typeof next.textFx === 'string' && window.FxText) {
      FxText.level(next.textFx);
    }

    updateHud();
  }


  /* ============================================================
     暂停菜单（Animus 归档系统）
     ------------------------------------------------------------
     界面在 animus/ 下，是**主菜单页和游戏页共用的一套**。
     本页只负责三件事：
       1. Esc 掀开它、Esc / 「继续游戏」收掉它
       2. 把瓦片上的动作翻译成桥接消息（本页不认识场景切换）
       3. 把当前进度报给顶栏（那是 C# 算的，本页只是转述）

     ## 动作也是瓦片，不是底栏按钮

     参考图里的桌面把「继续」「放弃记忆」「离开」和「归档」「物品」「数据库」
     混在**同一摞瓦片**里。所以这里也照做：注册三个 `run` 型的模块，
     它们的 order 让它们排在最上和最下，中间的才是文件夹。

     它们不是"界面"，只是三格瓦片 —— 这一点和别处的分工一致：
     界面归 animus/，流程归本文件。
     ============================================================ */

  function registerPauseTiles() {
    Animus.register({
      id: 'resume', no: '00', label: '继续游戏', order: -10,
      code: 'CMD · RESUME',
      desc: '合上试住记录，回到刚才那一句。',
      run: function () { Animus.close(); }
    });

    /* 「设置」是一格瓦片，三页在它里面 —— 和主菜单那边一致。
       摊在桌面上会让暂停菜单变成一条杂项列表，也不符合参考图的层级。 */
    Animus.register({
      id: 'settings', no: '50', label: '设置', order: 50,
      code: 'REC · 50 / OPTIONS',
      desc: '音频、文字与显示输出。游戏进行中没有网页立绘，所以这里是三页。',
      children: ['sound', 'text', 'display'],
      preview: function () {
        var s = AnimusSettings.get();
        return [
          ['主音量', Math.round(s.volume * 100) + '%'],
          ['文字', (s.textSpeed > 0 ? Math.round(1000 / s.textSpeed) : 0) + ' 字/秒']
        ];
      }
    });

    Animus.register({
      id: 'to-menu', no: '90', label: '回主菜单', order: 900,
      code: 'CMD · MAIN MENU',
      desc: '回到标题。读到哪里会自动记下，可以从「继续游戏」接上。',
      run: function () { leaveToMenu(); }
    });

    Animus.register({
      id: 'quit', no: '91', label: '退出游戏', order: 910,
      code: 'CMD · QUIT',
      desc: '直接退出。设置会保存，剧情进度不会。',
      run: function () { send('menu.quit', {}); }
    });
  }

  /* 三个动作瓦片只注册一次。放在脚本加载时就注册（不是等第一次开菜单），
     因为它们和设置那几页一样是"这个页面上有哪些瓦片"的一部分 ——
     后注册的话第一次打开会少几格。 */
  registerPauseTiles();

  /** 打开暂停菜单。已经开着就什么都不做（Esc 连按不会叠起来）。 */
  function openPause() {
    if (Animus.isOpen()) {
      return;
    }

    /* 进去之前先把自动播放停掉。
       不收的话：菜单盖在上面，底下的剧情还在自己往前走。 */
    state.autoPausedByMenu = state.auto;
    if (state.auto) {
      toggleAuto();
    }

    Animus.open({
      kicker: '试 住 记 录',
      title: '暂停',
      /* 顺序由各模块的 order 决定：
           01 继续游戏 → 02 记忆序列 → 03~05 设置 → 90 回主菜单 → 91 退出
         动作在最上、最下，文件夹在中间 —— 和参考图里那摞瓦片的排法一致。

         **顶栏读数（同步率 / 章节 / 进度）不在这里给。**
         它归记忆模块（见 memory-module.js 的 pushReadout）——
         那个模块是唯一知道"读到哪一章"的地方，主菜单和游戏页都用它那一份，
         免得两处各算一套、数字对不上。open 之后要立刻 warmUp 一次，
         否则会先闪一下空读数。 */
      modules: ['resume', 'memory', 'settings', 'to-menu', 'quit'],
      escLabel: '继续',
      actions: []
    });

    if (window.AnimusMemory && typeof AnimusMemory.warmUp === 'function') {
      AnimusMemory.warmUp();
    }

    /* 「跟随进度」那一套主题的依据是"现在读到哪一步了" —— 玩家多半是
       刚读完一段剧情才按的 Esc，所以这里必须按最新的进度重算一次。
       光靠设置模块那个一分钟一次的轮询，最坏要等一分钟屋子才换光。 */
    if (window.AnimusSettings && typeof AnimusSettings.refreshTheme === 'function') {
      AnimusSettings.refreshTheme();
    }
  }

  function bindPauseHandlers() {
    Animus.handlers.action = function (id) {
      if (id === 'resume') {
        Animus.close();
      } else if (id === 'menu') {
        /* 回主菜单场景。和左下角那个「主菜单」按钮同一件事 ——
           本页只发意图，换场景是 C# 的 WebSceneFlow 干的。
           走 leaveToMenu()：它负责"先升光、再发消息"，否则那一下是硬切。 */
        leaveToMenu();
      } else if (id === 'quit') {
        send('menu.quit', {});
      }
    };

    /* 关掉之后恢复自动播放。
       只在"是菜单把它停掉的"情况下恢复 —— 玩家自己按 A 关掉的自动
       不该因为开关一次菜单就被打开。 */
    Animus.handlers.closed = function () {
      if (state.autoPausedByMenu && !state.auto) {
        toggleAuto();
      }
      state.autoPausedByMenu = false;
    };

    /* 设置改了：本地立刻生效（手感要马上有反馈），再通知 C# 落盘。
       C# 会回一条 settings.apply 做最终确认，那时界面上显示的就是真值。 */
    AnimusSettings.handlers.changed = function (settings) {
      applySettings(settings);
      send('settings.changed', settings);
    };

    /* 切到记忆序列那一页时**重新问一次进度**。
       玩家可能是读了档之后才打开的暂停菜单，之前问的那次已经过期。
       （顶栏读数不在这里刷 —— 它归记忆模块，C# 一回话它自己就更新了，
       见 memory-module.js 的 pushReadout。） */
    Animus.handlers.page = function (id) {
      if (id === 'memory' || id === 'chapters') {
        send('story.progress.request', {});
      }
    };
  }

  /* ============================================================
     事件绑定
     ============================================================ */

  /**
   * 第 index 个选项的键位提示（A / B / C…）。
   *
   * **提示语和按钮右边那个小字共用它** —— 一个公式写两遍，
   * 迟早出现"提示里让你按 A、按钮上写的是别的"。
   */
  function choiceKeyLabel(index) {
    return String.fromCharCode(65 + index);
  }

  /**
   * 把按键换成选项序号，认不出来返回 -1。
   *
   * **字母是主路径**：按钮右边那个小字（`.choice-key`）显示的就是 A/B/C…，
   * 提示语里说的也是它 —— 屏幕上写着 A、按 A 却没反应，是这一版之前的实际状况
   * （那时只认 1-9）。数字留着当兼容，两套都认。
   */
  function choiceIndexFromKey(key) {
    /* 只认单个字符。event.key 对功能键给的是整个单词（"ArrowDown"、"Backspace"、
       "Control"…），不拦的话下面会按首字母把它们当成 A / B / C ——
       按一下退格就选中了第二项。 */
    if (!key || key.length !== 1) {
      return -1;
    }

    if (key >= '1' && key <= '9') {
      return parseInt(key, 10) - 1;
    }

    var upper = key.toUpperCase();

    if (upper >= 'A' && upper <= 'Z') {
      return upper.charCodeAt(0) - 65;
    }

    return -1;
  }

  function bindEvents() {
    window.addEventListener('resize', fitStage);

    // 键盘探针（捕获阶段，任何处理之前先记录）。
    // 用途：按 D 打开 HUD 就能看出按键到底有没有送进来 ——
    //   「按键 : 0 次」        → 按键没到网页，问题在 Unity 侧的转发
    //   「按键 : 3 次，最后 …」 → 按键到了，那问题就在前端的事件处理
    document.addEventListener('keydown', function (event) {
      state.keyCount++;
      state.lastKey = event.key + '  (code ' + event.code + ')';
      updateHud();
    }, true);

    // 点击舞台推进；但点控件/选项/结局按钮时不算
    dom.stage.addEventListener('click', function (event) {
      if (state.inSettings) { return; }

      /* 回看 / 记录开着：点它们外面 = 关上（记录页外面那层自己会关，这里管回看）。 */
      if (state.overlay) {
        if (!event.target.closest('#log, #book, #tabs')) { closeOverlay(); }
        return;
      }

      if (event.target.closest('#controls, #tabs, #choice-layer, #ending-layer, #hud, #dev-hud, #settings, #log, #book')) { return; }
      if (state.hidden) { toggleHidden(); return; }
      advance();
    });

    dom.endingRestart.addEventListener('click', function (event) {
      event.stopPropagation();
      restart();
    });

    /* 索引贴（#tabs）和开发用的开关（#controls）是同一套按钮，动作写在 data-action 上。 */
    function onActionClick(event) {
      var button = event.target.closest('button[data-action]');
      if (!button) { return; }
      event.stopPropagation();
      runAction(button.getAttribute('data-action'));
    }

    dom.tabs.addEventListener('click', onActionClick);
    dom.controls.addEventListener('click', onActionClick);

    /* 回看页顶上那张索引贴、记录页上的每一样东西，动作写在 data-do 上。 */
    dom.log.addEventListener('click', function (event) {
      if (event.target.closest('[data-do="close"]')) { event.stopPropagation(); closeOverlay(); }
    });

    dom.paper.addEventListener('click', function (event) {
      var target = event.target.closest('[data-do]');
      event.stopPropagation();
      if (!target) { return; }
      switch (target.getAttribute('data-do')) {
        case 'close': closeOverlay(); break;
        case 'older': turnPaper(-1); break;
        case 'newer': turnPaper(1); break;
      }
    });

    dom.book.addEventListener('click', function (event) {
      var target = event.target.closest('[data-do]');
      event.stopPropagation();
      if (target) { bookAction(target.getAttribute('data-do'), target); }
    });

    /* 滚轮往上 = 回看。 */
    dom.stage.addEventListener('wheel', function (event) {
      if (event.deltaY < 0 && !state.overlay && !state.inSettings && !state.hidden &&
          !dom.choiceLayer.classList.contains('show') && dom.endingLayer.classList.contains('hidden')) {
        openLog();
      }
    }, { passive: true });

    document.addEventListener('keydown', function (event) {
      /* 暂停菜单开着的时候，本页**一律不处理键盘**。
         它盖在最上面，此时空格/回车/1-9 该由菜单自己消化 ——
         不拦的话在菜单里按空格会顺手把底下的剧情翻一页。
         （Animus 自己的监听在另一条链上，不受这里影响。） */
      if (window.Animus && Animus.isOpen()) {
        return;
      }

      /* 设置页开着也一样：键盘归它。 */
      if (state.inSettings) { return; }

      /* 回看、记录开着：键盘归那一页。 */
      if (state.overlay) { overlayKey(event); return; }

      /* 选项键位：字母（屏幕上写的就是 A/B/C…）和数字都认 —— 见
         choiceIndexFromKey。**只在选项层开着的时候拦**：
         不然平时按 F / B / G 这些开发开关会被它吃掉。 */
      if (dom.choiceLayer.classList.contains('show')) {
        var pick = choiceIndexFromKey(event.key);

        if (pick >= 0) {
          var buttons = dom.choiceLayer.querySelectorAll('.choice-button');

          if (pick < buttons.length) {
            buttons[pick].click();
            event.preventDefault();
            return;
          }
        }

        /* ↑↓ 在选项之间移动焦点，回车 / 空格确认当前焦点。
           焦点停在哪一项上、停了多久，和鼠标悬停一样会被记下来。
           这里**直接调** setChoiceHover，不只靠按钮的 focus 事件：
           页面所在的窗口没有系统焦点时（离屏渲染的 WebView 可能如此），
           focus() 能改 activeElement，却不保证触发 focus 事件。 */
        var options = dom.choiceLayer.querySelectorAll('.choice-button');
        var focused = Array.prototype.indexOf.call(options, document.activeElement);

        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          var step = event.key === 'ArrowDown' ? 1 : -1;
          var target = focused < 0
            ? (step > 0 ? 0 : options.length - 1)
            : (focused + step + options.length) % options.length;

          if (options[target]) {
            options[target].focus();
            setChoiceHover(options[target].getAttribute('data-choice-key'));
          }
          event.preventDefault();
          return;
        }

        if ((event.key === 'Enter' || event.key === ' ') && focused >= 0) {
          options[focused].click();
          event.preventDefault();
          return;
        }
      }

      switch (event.key) {
        case ' ':
        case 'Enter':
          event.preventDefault();
          if (state.hidden) { toggleHidden(); } else { advance(); }
          break;
        case 'Escape':
          /* Esc 有三层，从下往上：先关结局页，再开/关暂停菜单。
             收掉的动作由 Animus 自己处理（它会回调 handlers.closed）。

             **必须 preventDefault**：Animus 自己也监听 Esc，而它的监听是在
             本文件之后注册的，所以同一个 Esc 会先到这里、再到它那里。
             不标记"已处理"的话，这里刚把菜单打开，它那边立刻又关掉。 */
          if (!dom.endingLayer.classList.contains('hidden')) {
            hideEnding();
          } else {
            /* 以前这里打开的是旧的暂停菜单（animus/）。现在是记录页：存、读、回桌面都在那本笔记本里。 */
            openBook();
          }
          event.preventDefault();
          break;
        case 'h': case 'H': toggleHidden(); break;
        case 't': case 'T': toggleTheme(); break;
        case 'd': case 'D': toggleHud(); break;
        case 'a': case 'A': toggleAuto(); break;
        case 'f': case 'F': toggleFast(); break;
        case 'l': case 'L': openLog(); break;
        case 'n': case 'N': openPaper(); break;
        case 'b': case 'B': toggleBackdrop(); break;
        case 'g': case 'G': toggleGuides(); break;

        case 'm': case 'M':
          // M 键 = 回主菜单场景（和左下角那个「主菜单」按钮同一件事）。
          // 本页**没有**菜单界面，所以这里不会"切出菜单来"，而是请求换场景。
          // 浏览器里预览时没人接这条消息，只会看到一条控制台日志 —— 这是对的，
          // 主菜单是独立页面，在浏览器里直接打开 menu/index.html 看即可。
          leaveToMenu();
          break;
      }
    });
  }

  /* ---------------- 启动 ---------------- */

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // 调试用：在控制台里可直接操作
  window.VN = {
    state: state,
    goTo: goTo,
    advance: advance,
    send: send,
    applySettings: applySettings,
    // 规则引擎（只有 standalone + 新格式剧本时才有）：VN.engine.state 看向量和标签
    get engine() { return state.engine; },
    // 桥接层本身也暴露出来（版本号、hostSpoken、手动发消息都在它身上）
    bridge: VNBridge
  };
})();
