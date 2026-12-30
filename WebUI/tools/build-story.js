#!/usr/bin/env node
/* ============================================================
   build-story.js —— 把 喵宇宙剧本/剧本.txt 编译成 WebUI/story.js
   ------------------------------------------------------------
   用法（在工程根目录）：

     node WebUI/tools/build-story.js
     node WebUI/tools/build-story.js --draft 新剧本.txt     把一份还没写完的草稿编成 WebUI/story.draft.js，
                                                          浏览器里用 index.html?story=draft 预览；不碰 story.js。
                                                          草稿可以没有结局，走到头是一张「草稿到此为止」。

   产物：
     WebUI/story.js          window.VN_STORY        完整剧本
     WebUI/story.legacy.js   window.VN_LEGACY       《谁的家》旧存档
     WebUI/story.sample.js   window.VN_SAMPLE_STORY 只有序章，story.js 缺失时的兜底

   为什么是一个 Node 脚本而不是 Unity 菜单：
     新剧本带分支、条件、标签、向量，C# 那边的 StoryScriptParser / StoryAsset
     还表达不了这些。在它们跟上之前，这个脚本是 story.js 的唯一来源。
     ⚠ Unity 菜单「WanXuan > 导出 Web 剧本」导出的是旧格式，会把这里的产物覆盖掉。

   ## 输出的数据结构（version 2）

   steps 是一个扁平数组，每一步都有 id。在旧格式的五种类型之外多了四种**控制步**，
   它们不产生画面，由 engine.js 决定下一步去哪：

     marker     章标题 / 场景标题。场景标题的 id 以数字开头（0-1、5A-2），带 day
     narration  旁白
     dialogue   对白（speaker）
     choice     选择节点：nodeId / phase / choices[{key,label,vector,tag}] / silence / forceHesitate
     end        结局卡：endingKey / endingTitle / endingMessage

     cond       【若：…】    条件成立走 next，不成立走 elseNext
     jump       无条件跳转   （【否则】之前、每个【分支】结尾）
     dispatch   【分支 X】   按该节点实际选的那一项跳到 targets[key]
     judge      【结局判定】 由引擎算出结局，跳到 ending-A … ending-E

   字段名沿用旧格式（markerTitle / stageNote / background / next / content / speaker /
   expression），所以 animus/memory-module.js 那些只读 marker 的代码不用改。

   ## 数值规则

   下面 RULES 里的数字对应 完整剧本.txt 附录第三、四节，两边必须一致。
   ============================================================ */

'use strict';

var fs = require('fs');
var path = require('path');
var FxText = require('../fx-text.js');   // 文字特效的标记（{红+抖|出去。}），这里只用它来校验

var ROOT = path.resolve(__dirname, '..', '..');
var SOURCE = path.join(ROOT, '新剧本.txt');
var OUT = path.join(ROOT, 'WebUI', 'story.js');
var OUT_SAMPLE = path.join(ROOT, 'WebUI', 'story.sample.js');
var OUT_DRAFT = path.join(ROOT, 'WebUI', 'story.draft.js');

var STORY_ID = 'resident_included';
var STORY_TITLE = '谁的家';

var RULES = {
  /* 一次犹豫：确认用时超过它，或切换次数不少于 hesitateSwitches，或沉默超时 */
  hesitateMs: 8000,
  hesitateSwitches: 3,
  /* 「曾停留X未选」：在 X 上累计停留不少于它 */
  dwellMinMs: 2000,
  /* 单次停留超过它视为玩家离开，之后的时间不计 */
  dwellCapMs: 30000,
  /* 悬停不足它不算一次"停留"（鼠标路过别的选项不该算切换） */
  stayMinMs: 350,
  /* 前期每次犹豫姿态 +1，累计上限 */
  earlyBonusCap: 4,
  /* 后期犹豫次数达到它 → 结局 E */
  lateHesitationsForE: 5,
  /* 结局象限阈值 */
  near: 5,
  equal: 5,
  /* 沉默计时走到这个比例时，尾尖停住 */
  tailStillAt: 0.7,
  tags: {
    lock: '锁上的窗',
    pet: '算在我名下',
    home: ['她的钥匙', '登记为同住人', '她自己写的']
  }
};

var ENDINGS = {
  A: { title: '我们的家', message: '外头报纸明天大概还会接着吵。\n屋里茶刚沏好，人就在对面坐着。' },
  B: { title: '都行', message: '我已经很久没有听见她说“不”了。' },
  C: { title: '常客', message: '我们还是住在同一间屋子里，\n只是她再也没偷夹我碗里的鱼板。' },
  D: { title: '空房子', message: '信箱上留给两个人的名牌，\n如今空着一半。' },
  E: { title: '没关上的门', message: '今天先过生日，\n麻烦事……明天再说吧。' }
};

/* 这些类型的步骤，默认接到"文件里的下一步" */
var LINKS_FORWARD = { marker: true, narration: true, dialogue: true, choice: true, cond: true };
/* 这些类型的步骤会带上演出说明、背景、表情 */
var IS_VISIBLE = { marker: true, narration: true, dialogue: true, choice: true };

function pad(n) {
  var s = String(n);
  while (s.length < 4) { s = '0' + s; }
  return s;
}

/* ------------------------------------------------------------
   条件：【若：…】方括号里的那一串
   ------------------------------------------------------------ */
function parseCondition(raw) {
  var parts = raw.split('且');
  var terms = [];

  for (var i = 0; i < parts.length; i++) {
    var part = parts[i].trim();
    var not = false;
    var m;

    if (part.charAt(0) === '非') {
      not = true;
      part = part.slice(1).trim();
    }

    if ((m = part.match(/^(?:标签)?「(.+)」$/))) {
      terms.push({ type: 'tag', name: m[1], not: not });
    } else if ((m = part.match(/^曾停留([A-D])未选(?:\s*于\s*(N\d+-\d+))?$/))) {
      terms.push({ type: 'dwelt', key: m[1], node: m[2] || '', not: not });
    } else if (part === '后期犹豫') {
      terms.push({ type: 'hesitated', not: not });
    } else if (part === '沉默') {
      terms.push({ type: 'silent', not: not });
    } else if ((m = part.match(/^确认用时小于(\d+)秒$/))) {
      terms.push({ type: 'fasterThan', ms: parseInt(m[1], 10) * 1000, not: not });
    } else if ((m = part.match(/^切换次数为(\d+)$/))) {
      terms.push({ type: 'switches', eq: parseInt(m[1], 10), not: not });
    } else {
      return null;
    }
  }

  return terms.length ? terms : null;
}

function parseVector(text) {
  var m = text.match(/距离\s*([+-]?\d+)\s*姿态\s*([+-]?\d+)/);
  return m ? { d: parseInt(m[1], 10), p: parseInt(m[2], 10) } : null;
}

function timeOfDay(sceneLine, fallback) {
  if (/傍晚|黄昏/.test(sceneLine)) { return 'evening'; }
  if (/深夜|夜/.test(sceneLine)) { return 'night'; }
  if (/清晨|白天|午后|早/.test(sceneLine)) { return 'day'; }
  return fallback;
}

/* ------------------------------------------------------------
   编译
   ------------------------------------------------------------ */
function compile(text, profile) {
  var endings = profile ? profile.endings : ENDINGS;
  var lines = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n');
  var steps = [];
  var errors = [];
  var counter = 0;
  var prev = null;

  var sceneId = 'story';
  var background = 'day';
  var phase = 'early';
  var keyNode = false;

  var pendingTargets = [];     // 等"下一步"的 id 出来再回填
  var pendingNotes = [];
  var pendingExpression = null;

  var sceneMarker = null;      // 刚发出的场景标题：【场景】写在它后面，时段要补回它身上
  var node = null;             // 当前选择节点：{ step, dispatch, mergeJumps, background }
  var collecting = null;       // 正在收选项和标注的 choice 步
  var condStack = [];
  var endingKey = '';
  var definedTags = {};

  /* 小区日报：【日报】到【日报结束】之间，一行一条「栏目｜标题｜正文」。
     一期一期收进 papers，随 story.js 一起给页面；刚收完的那一期挂到下一句台词上（step.paper），
     剧情走到那一句，这一期就算送到了，页面上的「日报」索引贴会亮。看不看随玩家。 */
  var papers = [];
  var pendingPaper = -1;
  var paperOpen = null;
  var currentDay = 0;

  function fail(lineNo, message) {
    errors.push('第 ' + lineNo + ' 行：' + message);
  }

  /** 文字里的特效标记写错了就报出来（语法见 fx-text.js 的文件头）。原文照样进 story.js，标记由网页解释。 */
  function checkFx(lineNo, text) {
    var problem = FxText.check(text);
    if (problem) { fail(lineNo, '文字特效标记有误：' + problem); }
    return text;
  }

  function emit(step, fixedId) {
    counter++;
    step.id = fixedId || (sceneId + '-' + pad(counter));

    if (prev && LINKS_FORWARD[prev.type] && prev.next === undefined) {
      prev.next = step.id;
    }

    for (var i = 0; i < pendingTargets.length; i++) {
      pendingTargets[i](step.id);
    }
    pendingTargets = [];

    if (IS_VISIBLE[step.type]) {
      step.background = background;

      if (pendingNotes.length) {
        step.stageNote = pendingNotes.join('\n');
        pendingNotes = [];
      }

      if (pendingExpression && step.type !== 'marker') {
        step.expression = pendingExpression;
        pendingExpression = null;
      }

      if (pendingPaper >= 0 && (step.type === 'narration' || step.type === 'dialogue')) {
        step.paper = pendingPaper;
        pendingPaper = -1;
      }
    }

    if (step.type !== 'marker') { sceneMarker = null; }

    if (profile && (step.content || step.type === 'choice')) { profile.stage(step, lineNo); }
    steps.push(step);
    prev = step;
    return step;
  }

  function closeEnding() {
    if (!endingKey) { return; }
    var info = endings[endingKey];
    emit({ type: 'end', endingKey: endingKey, endingTitle: info.title, endingMessage: info.message },
      'end-' + endingKey);
    endingKey = '';
  }

  function finishCollecting(lineNo) {
    if (!collecting) { return; }
    var step = collecting;
    collecting = null;

    if (!step.choices.length) { fail(lineNo, step.nodeId + ' 没有选项'); }

    /* 一个节点里的选项要么全是话、要么全是行动（剧本附录第一节）。
       话 = 整条在一对引号里；行动 = 整条没有引号。界面按 step.say 决定这一组便签怎么排。 */
    var kinds = {};
    step.choices.forEach(function (choice) {
      var kind = /^“[^“”]+”$/.test(choice.label) ? 'say' : /[“”]/.test(choice.label) ? 'mixed' : 'do';
      if (kind === 'mixed') { fail(lineNo, step.nodeId + ' 的选项 ' + choice.key + ' 里行动和话混在一起了：' + choice.label); }
      kinds[kind] = true;
    });
    if (kinds.say && kinds.do) { fail(lineNo, step.nodeId + ' 的选项有的是话、有的是行动，要统一成一种'); }
    step.say = !!kinds.say && !kinds.do;

    for (var i = 0; i < step.choices.length; i++) {
      var c = step.choices[i];
      if (!c.vector) { fail(lineNo, step.nodeId + ' 的选项 ' + c.key + ' 缺【向量】'); }
      if (!c.tag) { fail(lineNo, step.nodeId + ' 的选项 ' + c.key + ' 缺【标签】'); }
    }
    if (!step.silence && !(profile && profile.untimed)) { fail(lineNo, step.nodeId + ' 缺【沉默】'); }
  }

  function optionOf(step, key) {
    for (var i = 0; i < step.choices.length; i++) {
      if (step.choices[i].key === key) { return step.choices[i]; }
    }
    return null;
  }

  for (var n = 0; n < lines.length; n++) {
    var lineNo = n + 1;
    var line = lines[n].trim();
    var m;

    if (!line) { continue; }

    if (line.indexOf('附录：') === 0) { break; }

    /* ---- 日报 ---- */
    if (paperOpen) {
      if (line === '【日报结束】') {
        if (!paperOpen.items.length) { fail(lineNo, '这一期日报是空的'); }
        papers.push(paperOpen);
        pendingPaper = papers.length - 1;
        paperOpen = null;
        continue;
      }

      var cells = line.split('｜');
      if (cells.length !== 3 || !cells[0].trim() || !cells[1].trim() || !cells[2].trim()) {
        fail(lineNo, '日报的一条要写成「栏目｜标题｜正文」');
      } else {
        paperOpen.items.push({ column: cells[0].trim(), title: cells[1].trim(), body: checkFx(lineNo, cells[2].trim()) });
      }
      continue;
    }

    if (line === '【日报】') {
      if (collecting) { fail(lineNo, '【日报】不能写在选项和它的标注中间'); }
      paperOpen = { day: currentDay, items: [] };
      continue;
    }

    /* ---- 选择节点的选项和标注：紧跟在【玩家选项】后面 ---- */
    if (collecting) {
      if ((m = line.match(/^([A-D])\.\s*(.+)$/))) {
        collecting.choices.push({ key: m[1], label: checkFx(lineNo, m[2]) });
        continue;
      }

      if ((m = line.match(/^【向量】(.+)$/))) {
        m[1].split('｜').forEach(function (part) {
          var pm = part.trim().match(/^([A-D])：(.+)$/);
          var option = pm && optionOf(collecting, pm[1]);
          var vector = pm && parseVector(pm[2]);
          if (!option || !vector) { fail(lineNo, '【向量】看不懂：' + part); return; }
          option.vector = vector;
        });
        continue;
      }

      if ((m = line.match(/^【标签】(.+)$/))) {
        m[1].split('｜').forEach(function (part) {
          var pm = part.trim().match(/^([A-D])：(.+)$/);
          var option = pm && optionOf(collecting, pm[1]);
          if (!option) { fail(lineNo, '【标签】看不懂：' + part); return; }
          option.tag = pm[2].trim();
          definedTags[option.tag] = true;
        });
        continue;
      }

      if ((m = line.match(/^【沉默】(\d+)秒\s*→\s*(.+)$/))) {
        var silence = { ms: parseInt(m[1], 10) * 1000 };
        var rest = m[2];
        var sm;

        if ((sm = rest.match(/^视为([A-D])$/))) {
          silence.as = sm[1];
          if (!optionOf(collecting, sm[1])) { fail(lineNo, '【沉默】视为的选项不存在：' + sm[1]); }
        } else if ((sm = rest.match(/^分支 沉默（(.+?)；标签：(.+?)）$/))) {
          silence.branch = true;
          silence.vector = parseVector(sm[1]);
          silence.tag = sm[2].trim();
          definedTags[silence.tag] = true;
          if (!silence.vector) { fail(lineNo, '【沉默】的向量看不懂：' + sm[1]); }
        } else if ((sm = rest.match(/^直接进入结局分支 ([A-E])（标签：(.+?)）$/))) {
          silence.ending = sm[1];
          silence.vector = { d: 0, p: 0 };
          silence.tag = sm[2].trim();
          definedTags[silence.tag] = true;
        } else {
          fail(lineNo, '【沉默】看不懂：' + rest);
        }

        collecting.silence = silence;
        continue;
      }

      if ((m = line.match(/^【犹豫】选(.+?)：/))) {
        collecting.forceHesitate = m[1].match(/[A-D]/g) || [];
        continue;
      }

      if (line.indexOf('【计时】') === 0) {
        collecting.timed = true;
        continue;
      }

      finishCollecting(lineNo);
      /* 不 continue：这一行不属于选项块，按普通行继续处理 */
    }

    /* ---- 文件头 ---- */
    if (!steps.length && (line.charAt(0) === '《' || line.indexOf('完整剧本（') === 0 ||
        line.indexOf('题材：') === 0 || line.indexOf('主要角色') === 0)) {
      continue;
    }
    if (line.indexOf('====') === 0) { continue; }

    /* ---- 章标题 ---- */
    if ((m = line.match(/^(序章|终章|第[一二三四五六七八九十]+章)：(.+)$/))) {
      closeEnding();
      sceneId = m[1];
      emit({ type: 'marker', markerTitle: line, chapter: true }, m[1] + '-' + m[2]);
      continue;
    }

    /* ---- 结局分支标题 ---- */
    if ((m = line.match(/^结局分支 ([A-E])：《(.+)》$/))) {
      closeEnding();
      if (!endings[m[1]]) { fail(lineNo, '未知的结局：' + m[1]); }
      sceneId = 'ending-' + m[1];
      emit({ type: 'marker', markerTitle: line, chapter: true, endingKey: m[1] }, 'ending-' + m[1]);
      endingKey = m[1];
      continue;
    }

    /* ---- 场景标题 ---- */
    if ((m = line.match(/^(\d+[A-Z]?-\d+)\s+(.+)$/))) {
      sceneId = m[1];
      node = null;
      sceneMarker = emit({ type: 'marker', markerTitle: m[1] + '\u3000' + m[2] }, m[1]);
      continue;
    }

    if (line.charAt(0) === '【') {
      if ((m = line.match(/^【阶段】(前期|后期)$/))) {
        phase = m[1] === '后期' ? 'late' : 'early';
        continue;
      }

      if ((m = line.match(/^【日期】(.+)$/))) {
        var dm = m[1].match(/第\s*(\d+)\s*天/);
        if (prev && prev.type === 'marker' && !prev.chapter) {
          prev.day = dm ? parseInt(dm[1], 10) : 0;
          currentDay = prev.day;
        } else {
          fail(lineNo, '【日期】必须紧跟在场景标题后面');
        }
        continue;
      }

      if (line === '【关键节点】') {
        keyNode = true;
        continue;
      }

      if ((m = line.match(/^【玩家选项】(N\d+-\d+)$/))) {
        collecting = emit({ type: 'choice', nodeId: m[1], phase: phase, choices: [] }, m[1]);
        if (keyNode) { collecting.key = true; keyNode = false; }
        node = { step: collecting, dispatch: null, mergeJumps: [], background: background };
        continue;
      }

      if ((m = line.match(/^【若：(.+)】$/))) {
        var terms = parseCondition(m[1]);
        if (!terms) { fail(lineNo, '条件看不懂：' + m[1]); terms = []; }
        terms.forEach(function (term) {
          if (term.type === 'tag') { term._line = lineNo; }
        });
        condStack.push({ cond: emit({ type: 'cond', when: terms, raw: m[1] }), elseJump: null });
        continue;
      }

      if (line === '【否则】') {
        var open = condStack[condStack.length - 1];
        if (!open || open.elseJump) { fail(lineNo, '【否则】没有对应的【若】'); continue; }
        open.elseJump = emit({ type: 'jump' });
        (function (cond) {
          pendingTargets.push(function (id) { cond.elseNext = id; });
        })(open.cond);
        continue;
      }

      if (line === '【若结束】') {
        var closing = condStack.pop();
        if (!closing) { fail(lineNo, '【若结束】没有对应的【若】'); continue; }
        (function (c) {
          pendingTargets.push(function (id) {
            if (c.elseJump) { c.elseJump.next = id; } else { c.cond.elseNext = id; }
          });
        })(closing);
        continue;
      }

      if ((m = line.match(/^【分支 ([A-D]|沉默)】$/))) {
        if (!node) { fail(lineNo, '【分支】前面没有【玩家选项】'); continue; }
        var branchKey = m[1] === '沉默' ? 'S' : m[1];

        if (!node.dispatch) {
          node.dispatch = emit({ type: 'dispatch', nodeId: node.step.nodeId, targets: {} });
          node.background = background;
        } else {
          node.mergeJumps.push(emit({ type: 'jump' }));
          background = node.background;
        }

        (function (dispatch, key) {
          pendingTargets.push(function (id) { dispatch.targets[key] = id; });
        })(node.dispatch, branchKey);
        continue;
      }

      if (line === '【合流】') {
        if (!node || !node.dispatch) { fail(lineNo, '【合流】前面没有【分支】'); continue; }
        (function (jumps) {
          pendingTargets.push(function (id) {
            jumps.forEach(function (jump) { jump.next = id; });
          });
        })(node.mergeJumps);
        node = null;
        continue;
      }

      if (line.indexOf('【结局判定】') === 0) {
        emit({ type: 'judge' });
        continue;
      }

      /* ---- 其余的【…】都是演出说明 ---- */
      pendingNotes.push(line);

      if (line.indexOf('【场景】') === 0) {
        background = timeOfDay(line, background);
        if (sceneMarker) { sceneMarker.background = background; }

        /* 「【场景】阳台 / 深夜 / 雨」里地点后面的那几样（深夜 · 雨），界面左上角的场景条要用。
           一场里只记第一条【场景】的。 */
        if (sceneMarker && !sceneMarker.when) {
          sceneMarker.when = line.replace('【场景】', '').split('/').slice(1).map(function (part) { return part.trim(); }).filter(Boolean).join(' · ');
        }
      }

      if ((m = line.match(/^【立绘】\S+\s*\[(.+?)\]$/))) {
        pendingExpression = m[1] === '不在场' ? 'hidden' : m[1];
      }
      continue;
    }

    /* ---- 对白 / 旁白 ---- */
    if ((m = line.match(/^\[(.+?)\](.+)$/))) {
      emit({ type: 'dialogue', speaker: m[1].trim(), content: checkFx(lineNo, m[2].trim()) });
      continue;
    }

    emit({ type: 'narration', content: checkFx(lineNo, line) });
  }

  finishCollecting(lines.length);
  closeEnding();

  if (condStack.length) { errors.push('有 ' + condStack.length + ' 个【若】没有【若结束】'); }
  if (paperOpen) { errors.push('有一期【日报】没有【日报结束】'); }

  validate(steps, definedTags, errors, profile);

  return { steps: steps, errors: errors, papers: papers };
}

/* ------------------------------------------------------------
   校验：编出来的图必须是通的
   ------------------------------------------------------------ */
function validate(steps, definedTags, errors, profile) {
  var byId = {};
  var i;

  for (i = 0; i < steps.length; i++) {
    if (byId[steps[i].id]) { errors.push('重复的步骤 id：' + steps[i].id); }
    byId[steps[i].id] = steps[i];
  }

  function need(step, field, target) {
    if (!target || !byId[target]) {
      errors.push(step.id + '（' + step.type + '）的 ' + field + ' 指向不存在的步骤：' + target);
    }
  }

  for (i = 0; i < steps.length; i++) {
    var step = steps[i];

    switch (step.type) {
      case 'end':
        break;

      case 'judge':
        Object.keys(profile ? profile.endings : ENDINGS).forEach(function (key) { need(step, 'ending-' + key, 'ending-' + key); });
        break;

      case 'dispatch':
        var choice = byId[step.nodeId];
        if (!choice) { errors.push(step.id + ' 找不到节点 ' + step.nodeId); break; }
        choice.choices.forEach(function (c) { need(step, 'targets.' + c.key, step.targets[c.key]); });
        if (choice.silence && choice.silence.branch) { need(step, 'targets.S', step.targets.S); }
        break;

      case 'cond':
        need(step, 'next', step.next);
        need(step, 'elseNext', step.elseNext);
        step.when.forEach(function (term) {
          if (term.type === 'tag' && !definedTags[term.name]) {
            errors.push('第 ' + term._line + ' 行：条件里的标签「' + term.name + '」没有任何选项会写入');
          }
          if (term.type === 'dwelt' && term.node && !byId[term.node]) {
            errors.push(step.id + ' 的条件指向不存在的节点：' + term.node);
          }
          delete term._line;
        });
        break;

      case 'choice':
        need(step, 'next', step.next);
        if (step.silence && step.silence.ending) {
          need(step, 'silence.ending', 'ending-' + step.silence.ending);
        }
        break;

      default:
        need(step, 'next', step.next);
        break;
    }
  }

  var required = profile ? profile.requiredTags : [RULES.tags.lock, RULES.tags.pet].concat(RULES.tags.home);
  required.forEach(function (tag) {
    if (!definedTags[tag]) { errors.push('结局规则用到的标签「' + tag + '」在剧本里不存在'); }
  });
}

/* ------------------------------------------------------------
   输出
   ------------------------------------------------------------ */
function render(globalName, header, story) {
  var body = story.steps.map(function (step) {
    return '    ' + JSON.stringify(step);
  }).join(',\n');

  var meta = {};
  Object.keys(story).forEach(function (key) {
    if (key !== 'steps') { meta[key] = story[key]; }
  });

  var head = JSON.stringify(meta, null, 2);
  head = head.slice(0, head.lastIndexOf('}')).replace(/\s+$/, '');

  return '/* ' + header + ' */\n\n' +
    'window.' + globalName + ' = ' + head + ',\n  "steps": [\n' + body + '\n  ]\n};\n';
}

function buildSample(steps) {
  /* 只留序章：从头到第一章的章标题之前 */
  var cut = steps.length;
  for (var i = 1; i < steps.length; i++) {
    if (steps[i].type === 'marker' && steps[i].chapter) { cut = i; break; }
  }

  var kept = JSON.parse(JSON.stringify(steps.slice(0, cut)));
  var inside = {};
  kept.forEach(function (step) { inside[step.id] = true; });

  var END = 'sample-end';
  function fix(target) { return inside[target] ? target : END; }

  kept.forEach(function (step) {
    if (step.next !== undefined) { step.next = fix(step.next); }
    if (step.elseNext !== undefined) { step.elseNext = fix(step.elseNext); }
    if (step.targets) {
      Object.keys(step.targets).forEach(function (key) { step.targets[key] = fix(step.targets[key]); });
    }
  });

  kept.push({
    id: END, type: 'end', endingKey: '',
    endingTitle: '样本到此为止',
    endingMessage: '这是内置样本，只有序章。\n运行 node WebUI/tools/build-story.js 生成完整的 story.js。'
  });

  return kept;
}

/** 草稿可以没写完：没有结局不算错，走到头的地方接一张「草稿到此为止」。 */
function finishDraft(result) {
  var END = 'draft-end';

  result.errors = result.errors.filter(function (error) {
    return !/结局规则用到的标签/.test(error) && !/指向不存在的步骤：undefined$/.test(error);
  });

  result.steps.forEach(function (step) {
    if (LINKS_FORWARD[step.type] && step.next === undefined) { step.next = END; }
  });

  result.steps.push({
    id: END, type: 'end', endingKey: '',
    endingTitle: '草稿到此为止',
    endingMessage: '后面的还没有写。'
  });
}

function main() {
  var args = process.argv.slice(2);
  var draft = args[0] === '--draft';
  var source = draft ? path.resolve(ROOT, args[1] || '新剧本.txt') : SOURCE;

  var text = fs.readFileSync(source, 'utf8');
  var result = compile(text);
  if (draft) { finishDraft(result); }

  if (result.errors.length) {
    console.error('剧本编译失败，共 ' + result.errors.length + ' 处：');
    result.errors.forEach(function (error) { console.error('  - ' + error); });
    process.exit(1);
  }

  var steps = result.steps;
  var count = {};
  steps.forEach(function (step) { count[step.type] = (count[step.type] || 0) + 1; });

  if (draft) {
    fs.writeFileSync(OUT_DRAFT, render('VN_STORY', '由 WebUI/tools/build-story.js --draft 从 ' + path.basename(source) + ' 生成的草稿预览，不要手改。', {
      version: 2, storyId: STORY_ID + '_draft', storyTitle: STORY_TITLE, isDraft: true, rules: RULES, papers: result.papers, steps: steps
    }));

    console.log('已生成草稿预览 ' + path.relative(ROOT, OUT_DRAFT) + '：' + steps.length + ' 步，日报 ' + result.papers.length + ' 期');
    console.log('  ' + Object.keys(count).sort().map(function (type) {
      return type + ' ' + count[type];
    }).join(' / '));
    return;
  }

  var mainStory = require('./miao-story.js')(compile, RULES);
  var note = '由 WebUI/tools/build-story.js 从 喵宇宙剧本/剧本.txt 生成，不要手改。';
  fs.writeFileSync(path.join(ROOT, 'WebUI', 'story.legacy.js'), render('VN_LEGACY',
    '由新剧本.txt 生成，只用于兼容《谁的家》存档，不要手改。', {
      version: 2, storyId: STORY_ID, storyTitle: STORY_TITLE, rules: RULES, papers: result.papers, steps: steps
    }));
  fs.writeFileSync(OUT, render('VN_STORY', note, mainStory));
  fs.writeFileSync(OUT_SAMPLE, render('VN_SAMPLE_STORY', note + ' 仅序章。', Object.assign({}, mainStory, {
    isSample: true, steps: buildSample(mainStory.steps)
  })));
  console.log('已生成《喵宇宙》主线 ' + mainStory.steps.length + ' 步，另保留旧版 ' + steps.length + ' 步。');
}

if (require.main === module) {
  main();
}

module.exports = { compile: compile, RULES: RULES, ENDINGS: ENDINGS };
