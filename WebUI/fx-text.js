/* ============================================================
   fx-text.js —— 文字特效（全游戏通用）
   ------------------------------------------------------------
   任何一段文字里都可以写标记：

     {效果|文字}            一种效果
     {红+抖|出去。}         几种效果叠在一起，用 + 连
     {注=她记的是房子的账|账簿}   带参数的效果，用 = 给参数
     \{ \} \|               要显示花括号或竖线本身时，前面加反斜杠

   效果（中文名和英文名都认）：

     颜色    红 red     蓝 blue     金 gold     紫 violet    灰 dim
     轻重    重 big     轻 small
     动      抖 shake   急促的抖（生气、惊吓）
             颤 tremble 缓慢的抖（压着的情绪；参考《杀戮尖塔》事件文本）
             波 wave    上下起伏（轻松、哼着说）
             渗 bleed   一个字一个字慢慢变红，变完就停住
             敲 stamp   落字时轻弹一次
             亮 glint   从原墨色晕亮一次，落到指定颜色（如 {蓝+亮|四芒星}）
             划 strike  在短语上划一道斜线（如 {划|占领全世界}）
             —— 抖 / 颤 / 波 / 敲 都是在挪位置，同一段文字只能用一种
     节奏    慢 slow    打字机打到这里放慢（只在对话里有意义）
     可交互  注 note    光标停上去浮出一句说明：{注=说明|文字}
             触 tap     可以点的文字：{触=名字|文字}，点了会在它身上派发 fxtap 事件，
                        detail 是 { id: 名字, text: 文字 }

   写错的标记（不认识的效果名、没有竖线）不会报错，会原样显示出来；
   剧本里的由 tools/build-story.js 在编译时拦住（用下面的 check）。

   用法：

     FxText.set(element, '……{红+抖|出去。}')      一次画完
     var t = FxText.typer(element, text);          打字机：先建好，再一点点露出来
     t.reveal(3);                                  露出前 3 个字（只增不减，不会重画已有的字）
     FxText.plain(text)                            去掉标记后的纯文字
     FxText.level('off' | 'soft' | 'full')         全局强度（设置里的「文字特效」）

   样式在 fx-text.css，本文件加载时会自己把它挂进页面。
   Node 里也能 require（只有 parse / plain / check 可用），编译器靠它校验剧本。
   ============================================================ */

(function () {
  'use strict';

  var NAMES = {
    '红': 'red', 'red': 'red', '蓝': 'blue', 'blue': 'blue', '金': 'gold', 'gold': 'gold', '灰': 'dim', 'dim': 'dim',
    '重': 'big', 'big': 'big', '轻': 'small', 'small': 'small',
    '抖': 'shake', 'shake': 'shake', '颤': 'tremble', 'tremble': 'tremble', '波': 'wave', 'wave': 'wave',
    '紫': 'violet', 'violet': 'violet',
    '渗': 'bleed', 'bleed': 'bleed', '敲': 'stamp', 'stamp': 'stamp',
    '亮': 'glint', 'glint': 'glint', '划': 'strike', 'strike': 'strike',
    '慢': 'slow', 'slow': 'slow',
    '注': 'note', 'note': 'note', '触': 'tap', 'tap': 'tap'
  };

  /* 这几种要参数，没给就算写错。 */
  var NEEDS_ARG = { note: true, tap: true };

  /* 会动的效果各自的动画。i 是这个字在整段里的序号，run 是它在这一段效果里的序号。
     每个字的起点错开，否则一整句会像一块板子一样同进同退。 */
  var MOTION = {
    shake: function (i) {
      return 'fx-shake ' + (0.30 + (i % 3) * 0.045).toFixed(3) + 's steps(1) ' + (-(i * 0.137) % 0.4).toFixed(3) + 's infinite';
    },
    tremble: function (i) {
      return 'fx-tremble ' + (2.3 + (i % 4) * 0.22).toFixed(2) + 's ease-in-out ' + (-(i * 0.41) % 2.6).toFixed(2) + 's infinite';
    },
    wave: function (i) {
      return 'fx-wave 1.5s ease-in-out ' + (-(i * 0.11) % 1.5).toFixed(2) + 's infinite';
    },
    stamp: function (i, run) {
      return 'fx-stamp .29s ease-out ' + Math.min(run * 24, 96) + 'ms both';
    },
    glint: function (i, run) {
      return 'fx-glint .78s ease-in-out ' + Math.min(run * 38, 190) + 'ms both';
    },
    bleed: function (i, run) {
      return 'fx-bleed 1.6s ease-out ' + (0.25 + run * 0.16).toFixed(2) + 's both';
    }
  };

  /* ---------- 解析 ---------- */

  /** 读 "{" 后面的效果头，到 "|" 为止。写错了返回 null。 */
  function readHeader(src, at) {
    var bar = -1;

    for (var i = at; i < src.length; i++) {
      var ch = src.charAt(i);
      if (ch === '|') { bar = i; break; }
      if (ch === '{' || ch === '}' || ch === '\n') { break; }
    }

    if (bar < 0) { return null; }

    var fx = [];
    var args = {};
    var parts = src.slice(at, bar).split('+');

    for (var p = 0; p < parts.length; p++) {
      var eq = parts[p].indexOf('=');
      var raw = (eq < 0 ? parts[p] : parts[p].slice(0, eq)).trim();
      var name = Object.prototype.hasOwnProperty.call(NAMES, raw) ? NAMES[raw] : '';

      if (!name) { return null; }
      if (NEEDS_ARG[name] && eq < 0) { return null; }

      fx.push(name);
      if (eq >= 0) { args[name] = parts[p].slice(eq + 1); }
    }

    return { fx: fx, args: args, next: bar + 1 };
  }

  /**
   * 把带标记的文字拆成一个个字。
   * 返回 { plain, chars, errors }；chars[i] = { ch, fx: [效果名], args, cls, slow, run, gid }。
   * plain 的第 i 个字就是 chars[i].ch，所以打字机可以直接拿 plain 的下标来用。
   */
  function parse(src) {
    src = String(src == null ? '' : src);

    var chars = [];
    var errors = [];
    var nextGroup = 1;

    function push(ch, ctx) {
      chars.push({ ch: ch, fx: ctx.fx, args: ctx.args, cls: ctx.cls, slow: ctx.slow, gid: ctx.gid, run: ctx.count++ });
    }

    function walk(at, ctx, depth) {
      while (at < src.length) {
        var ch = src.charAt(at);

        if (ch === '\\' && '{}|\\'.indexOf(src.charAt(at + 1)) >= 0 && at + 1 < src.length) {
          push(src.charAt(at + 1), ctx);
          at += 2;
          continue;
        }

        if (ch === '}' && depth > 0) { return at + 1; }

        if (ch === '{') {
          var head = readHeader(src, at + 1);

          if (head) {
            var fx = ctx.fx.concat(head.fx.filter(function (name) { return ctx.fx.indexOf(name) < 0; }));
            var args = {};
            var key;

            for (key in ctx.args) { args[key] = ctx.args[key]; }
            for (key in head.args) { args[key] = head.args[key]; }

            var grouped = head.fx.some(function (name) { return name === 'note' || name === 'tap' || name === 'strike'; });

            at = walk(head.next, {
              fx: fx,
              args: args,
              cls: fx.filter(function (name) { return name !== 'slow' && name !== 'note' && name !== 'tap' && name !== 'strike'; })
                .map(function (name) { return 'fx-' + name; }).join(' '),
              slow: fx.indexOf('slow') >= 0,
              gid: grouped ? nextGroup++ : ctx.gid,
              count: 0
            }, depth + 1);
            continue;
          }

          errors.push('第 ' + (at + 1) + ' 个字符处的 { 不是合法的标记：' + src.slice(at, at + 16));
        }

        push(ch, ctx);
        at++;
      }

      if (depth > 0) { errors.push('有 { 没有配对的 }'); }
      return at;
    }

    walk(0, { fx: [], args: {}, cls: '', slow: false, gid: 0, count: 0 }, 0);

    return {
      plain: chars.map(function (c) { return c.ch; }).join(''),
      chars: chars,
      errors: errors
    };
  }

  function plain(src) { return parse(src).plain; }

  /** 标记写得对不对。对返回 ''，不对返回第一条问题。 */
  function check(src) {
    var errors = parse(src).errors;
    return errors.length ? errors[0] : '';
  }

  /* ---------- 画到页面上 ---------- */

  /**
   * 打字机。建的时候把 element 清空，之后 reveal(n) 只往后补字：
   * 已经在页面上的字不会被重画，所以它们的动画不会因为后面在打字而重来。
   */
  function typer(element, text) {
    var parsed = (text && text.chars) ? text : parse(text);
    var chars = parsed.chars;
    var shown = 0;
    var tail = null;     // 末尾那个纯文字节点，没效果的字直接接在它后面
    var group = null;    // 正在填入的整段标记（注、触、划）

    element.textContent = '';

    function shell(c) {
      var node = document.createElement('span');

      if (c.fx.indexOf('tap') >= 0) {
        node.className = 'fx-tap';
        node.setAttribute('data-tap', c.args.tap);
        node.setAttribute('role', 'button');
        node.tabIndex = 0;
      }

      if (c.fx.indexOf('note') >= 0) {
        node.className += (node.className ? ' ' : '') + 'fx-note';
        node.setAttribute('data-note', c.args.note);
        node.tabIndex = 0;
      }

      if (c.fx.indexOf('strike') >= 0) { node.classList.add('fx-strike'); }
      return node;
    }

    function append(c, index) {
      var parent = element;

      if (c.gid) {
        if (!group || group.gid !== c.gid) {
          group = { gid: c.gid, node: shell(c) };
          element.appendChild(group.node);
          tail = null;
        }
        parent = group.node;
      } else if (group) {
        group = null;
        tail = null;
      }

      if (!c.cls) {
        if (tail && tail.parentNode === parent && parent.lastChild === tail) {
          tail.appendData(c.ch);
        } else {
          tail = document.createTextNode(c.ch);
          parent.appendChild(tail);
        }
        return;
      }

      var span = document.createElement('span');
      var motion = [];

      for (var i = 0; i < c.fx.length; i++) {
        if (MOTION[c.fx[i]]) { motion.push(MOTION[c.fx[i]](index, c.run)); }
      }

      span.className = 'fx-c ' + c.cls;
      span.textContent = c.ch;
      if (motion.length) { span.style.animation = motion.join(', '); }

      parent.appendChild(span);
      tail = null;
    }

    return {
      length: chars.length,
      plain: parsed.plain,
      /** 第 i 个字要不要放慢（{慢|…}）。 */
      slowAt: function (i) { return !!(chars[i] && chars[i].slow); },
      reveal: function (count) {
        count = Math.min(count, chars.length);
        while (shown < count) { append(chars[shown], shown); shown++; }
      }
    };
  }

  function set(element, text) {
    var t = typer(element, text);
    t.reveal(t.length);
    return t;
  }

  /** 全局强度：off 不动（颜色还在）、soft 幅度减半、full 原样。 */
  function level(mode) {
    if (typeof document === 'undefined') { return; }
    document.documentElement.setAttribute('data-fx', mode === 'off' || mode === 'soft' ? mode : 'full');
  }

  var api = { parse: parse, plain: plain, check: check, typer: typer, set: set, level: level };

  if (typeof module !== 'undefined' && module.exports) { module.exports = api; }
  if (typeof window === 'undefined') { return; }

  window.FxText = api;

  /* 样式表就在本文件旁边，自己挂上，省得每一页都记着多写一行 <link>。 */
  (function () {
    var me = document.currentScript;
    if (!me || !me.src || document.querySelector('link[data-fx-text]')) { return; }

    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = me.src.replace(/fx-text\.js(\?.*)?$/, 'fx-text.css');
    link.setAttribute('data-fx-text', '');
    document.head.appendChild(link);
  })();

  /* 可以点的文字：鼠标点、或者焦点在它上面时按回车 / 空格。 */
  function fire(event) {
    var node = event.target && event.target.closest ? event.target.closest('.fx-tap') : null;
    if (!node) { return; }
    if (event.type === 'keydown' && event.key !== 'Enter' && event.key !== ' ') { return; }

    event.preventDefault();
    event.stopPropagation();
    node.dispatchEvent(new CustomEvent('fxtap', {
      bubbles: true,
      detail: { id: node.getAttribute('data-tap'), text: node.textContent }
    }));
  }

  document.addEventListener('click', fire, true);
  document.addEventListener('keydown', fire, true);
})();
