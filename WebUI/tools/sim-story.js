#!/usr/bin/env node
/* ============================================================
   sim-story.js —— 不开浏览器，批量试走剧本
   ------------------------------------------------------------
   用法（在工程根目录，先跑过 build-story.js）：

     node WebUI/tools/sim-story.js

   它做三件事，任何一件不成立就以非零状态退出：
     1. 几条写死的典型路线，各自必须走到预期的结局
     2. 几千条随机路线，每一条都必须走得到某个结局卡（不断链、不死循环）
     3. 随机路线合起来必须踩到剧本里的每一步（没有写了却永远播不到的内容）

   另外打印随机路线的结局分布和向量范围 —— 调附录里的阈值时看这个。
   用的是和浏览器里同一份 engine.js，所以这里走得通，页面上的分支逻辑就是通的。
   ============================================================ */

'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var WEBUI = path.resolve(__dirname, '..');
var VNEngine = require(path.join(WEBUI, 'engine.js'));

function loadStory() {
  var sandbox = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(WEBUI, 'story.js'), 'utf8'), sandbox);
  return sandbox.window.VN_STORY;
}

/**
 * 走一遍。decide(step, engine) 返回这个节点上玩家的操作：
 *   { key, timedOut, elapsedMs, switches, dwell }
 */
function walk(story, decide, visited) {
  var engine = VNEngine.create(story);
  var step = story.steps[0];
  var guard = 0;

  while (step && guard++ < 20000) {
    if (visited) { visited[step.id] = true; }

    if (step.type === 'end') {
      return { ending: step.endingKey, engine: engine, steps: guard };
    }

    var nextId;

    if (step.type === 'choice') {
      nextId = engine.resolveChoice(step, decide(step, engine)).next;
    } else if (engine.isControl(step)) {
      nextId = engine.next(step);
    } else {
      nextId = step.next;
    }

    var target = engine.lookup(nextId);
    if (!target) {
      throw new Error('断链：' + step.id + '（' + step.type + '）→ ' + nextId);
    }
    step = target;
  }

  throw new Error('走了 ' + guard + ' 步还没到结局，多半是死循环');
}

function quick(key) {
  return { key: key, timedOut: false, elapsedMs: 2000, switches: 0, dwell: {} };
}

function fixed(map, tweak) {
  return function (step) {
    var key = map[step.nodeId];
    if (!key) { throw new Error('路线里没写 ' + step.nodeId); }
    var input = quick(key);
    return tweak ? tweak(step, input) : input;
  };
}

var GOOD = {
  'N0-1': 'C', 'N0-2': 'C', 'N1-1': 'A', 'N1-2': 'B', 'N1-3': 'B', 'N1-4': 'A',
  'N2-1': 'B', 'N2-2': 'B', 'N2-3': 'B', 'N2-4': 'B',
  'N3-1': 'B', 'N3-2': 'B', 'N3-3': 'B', 'N4-1': 'B', 'N4-2': 'B', 'N4-3': 'A', 'N5-1': 'C'
};

var CONTROL = {
  'N0-1': 'A', 'N0-2': 'A', 'N1-1': 'A', 'N1-2': 'A', 'N1-3': 'A', 'N1-4': 'B',
  'N2-1': 'A', 'N2-2': 'A', 'N2-3': 'A', 'N2-4': 'A',
  'N3-1': 'A', 'N3-2': 'C', 'N3-3': 'A', 'N4-1': 'A', 'N4-2': 'A', 'N4-3': 'A', 'N5-1': 'A'
};

var DISTANT = {
  'N0-1': 'B', 'N0-2': 'C', 'N1-1': 'B', 'N1-2': 'C', 'N1-3': 'C', 'N1-4': 'C',
  'N2-1': 'B', 'N2-2': 'C', 'N2-3': 'C', 'N2-4': 'C',
  'N3-1': 'B', 'N3-2': 'B', 'N3-3': 'C', 'N4-1': 'C', 'N4-2': 'D', 'N4-3': 'A', 'N5-1': 'B'
};

var COLD = {
  'N0-1': 'A', 'N0-2': 'B', 'N1-1': 'C', 'N1-2': 'C', 'N1-3': 'A', 'N1-4': 'B',
  'N2-1': 'C', 'N2-2': 'A', 'N2-3': 'A', 'N2-4': 'A',
  'N3-1': 'C', 'N3-2': 'A', 'N3-3': 'A', 'N4-1': 'C', 'N4-2': 'A', 'N4-3': 'C', 'N5-1': 'A'
};

var CASES = [
  { name: '靠近且平等，每次都很快', expect: 'A', decide: fixed(GOOD) },
  { name: '靠近但替她决定', expect: 'B', decide: fixed(CONTROL) },
  { name: '尊重但一直留出距离', expect: 'C', decide: fixed(DISTANT) },
  { name: '又远又替她决定', expect: 'D', decide: fixed(COLD) },
  {
    name: '全程不选，等沉默超时', expect: 'E',
    decide: function () { return { key: null, timedOut: true, elapsedMs: 20000, switches: 0, dwell: {} }; }
  },
  {
    name: '选的都对，但每次都想很久', expect: 'E',
    decide: fixed(GOOD, function (step, input) { input.elapsedMs = 12000; return input; })
  },
  {
    name: '前期想很久、后期很快（犹豫的含义反转）', expect: 'A',
    decide: fixed(GOOD, function (step, input) {
      if (step.phase === 'early') { input.elapsedMs = 12000; }
      return input;
    })
  }
];

function main() {
  var story = loadStory();
  var failed = 0;

  console.log('剧本：' + story.storyTitle + '，' + story.steps.length + ' 步\n');
  console.log('一、典型路线');

  CASES.forEach(function (test) {
    var result = walk(story, test.decide);
    var s = result.engine.state;
    var ok = result.ending === test.expect;
    if (!ok) { failed++; }

    console.log('  ' + (ok ? '通过' : '不符') + '  ' + test.name +
      ' → 结局 ' + result.ending + (ok ? '' : '（预期 ' + test.expect + '）') +
      '   距离 ' + s.d + ' 姿态 ' + s.p + ' 后期犹豫 ' + s.lateHesitations);
  });

  /* 「曾停留X未选」这条条件要真的能触发 */
  var visitedDwell = {};
  walk(story, fixed(GOOD, function (step, input) {
    if (step.nodeId === 'N0-2') { input.dwell = { A: 3000 }; }
    return input;
  }), visitedDwell);

  var dwellCond = story.steps.filter(function (step) {
    return step.type === 'cond' && step.raw === '曾停留A未选';
  })[0];
  var dwellOk = dwellCond && visitedDwell[dwellCond.next];
  if (!dwellOk) { failed++; }
  console.log('  ' + (dwellOk ? '通过' : '不符') + '  在 A 上停了 3 秒再选 C → 她会点破（N0-2）');

  console.log('\n二、随机路线');

  var RUNS = 5000;
  var visited = {};
  var endings = {};
  var range = { dMin: 99, dMax: -99, pMin: 99, pMax: -99 };
  var seed = 20261129;

  function random() {
    /* 固定种子：同一份剧本每次跑出来的数字一样，方便前后对比 */
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  }

  for (var run = 0; run < RUNS; run++) {
    var result = walk(story, function (step) {
      /* 模拟的是"选项随机、节奏正常"的玩家：大约四分之一的节点会被判成犹豫
         （8% 沉默超时 + 两成想得久 + 一成来回切换）。全按均匀分布抽的话
         几乎每个节点都算犹豫，九成路线会落进结局 E，看不出别的结局的比例。 */
      if (random() < 0.08) {
        return { key: null, timedOut: true, elapsedMs: step.silence.ms, switches: 0, dwell: {} };
      }

      var choices = step.choices;
      var dwell = {};
      choices.forEach(function (c) { dwell[c.key] = Math.floor(random() * 4000); });

      return {
        key: choices[Math.floor(random() * choices.length)].key,
        timedOut: false,
        elapsedMs: random() < 0.8 ? 1000 + Math.floor(random() * 6000) : 8000 + Math.floor(random() * 6000),
        switches: random() < 0.9 ? Math.floor(random() * 3) : 3 + Math.floor(random() * 2),
        dwell: dwell
      };
    }, visited);

    endings[result.ending] = (endings[result.ending] || 0) + 1;

    var s = result.engine.state;
    range.dMin = Math.min(range.dMin, s.d); range.dMax = Math.max(range.dMax, s.d);
    range.pMin = Math.min(range.pMin, s.p); range.pMax = Math.max(range.pMax, s.p);
  }

  console.log('  ' + RUNS + ' 条全部走到了结局卡');
  console.log('  结局分布：' + Object.keys(endings).sort().map(function (key) {
    return key + ' ' + (endings[key] / RUNS * 100).toFixed(1) + '%';
  }).join('  '));
  console.log('  向量范围：距离 ' + range.dMin + ' ~ ' + range.dMax + '，姿态 ' + range.pMin + ' ~ ' + range.pMax);

  ['A', 'B', 'C', 'D', 'E'].forEach(function (key) {
    if (!endings[key]) {
      failed++;
      console.log('  不符  随机路线里一次都没走到结局 ' + key);
    }
  });

  console.log('\n三、覆盖');

  var unreached = story.steps.filter(function (step) { return !visited[step.id]; });
  if (unreached.length) {
    failed++;
    console.log('  不符  有 ' + unreached.length + ' 步从来没被走到：');
    unreached.slice(0, 20).forEach(function (step) {
      console.log('    ' + step.id + '  ' + step.type + '  ' + (step.content || step.raw || step.markerTitle || ''));
    });
  } else {
    console.log('  ' + story.steps.length + ' 步全部走到过');
  }

  console.log(failed ? '\n有 ' + failed + ' 项不符。' : '\n全部通过。');
  process.exit(failed ? 1 : 0);
}

main();
