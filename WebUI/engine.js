/* ============================================================
   engine.js —— 剧情规则引擎（不碰 DOM）
   ------------------------------------------------------------
   只在 **standalone 模式**下使用：浏览器里 JS 自己遍历剧本时，
   分支往哪走、标签记了什么、向量走到哪、算不算犹豫、最后是哪个结局，
   都由这里算。接进 Unity 之后这些归 C#，本文件不参与
   （那时 app.js 是哑视图，只把玩家的操作轨迹报上去）。

   它不认识页面：app.js 把"玩家怎么选的"交进来，它回答"下一步去哪"。
   所以同一份代码也能在 Node 里跑（tools/sim-story.js 用它批量试走剧本）。

   数据来自 story.js（tools/build-story.js 生成，version 2）：
     story.rules   数值规则，对应 完整剧本.txt 附录第三、四节
     story.steps   其中 choice / cond / jump / dispatch / judge 归这里处理

   ## 两个轴

     d  距离：正 = 主动靠近，负 = 留出空间
     p  姿态：正 = 平等、让她自己决定，负 = 照料、替她决定

   ## 犹豫

     一次犹豫 = 确认用时过长，或来回切换太多，或沉默超时，或节点指定
     前期（序章到第二章）：姿态 +1，全程累计有上限
     后期（第三章起）    ：距离 -1，并计数；次数够了就是结局 E
   ============================================================ */

(function (root) {
  'use strict';

  function create(story) {
    var rules = story.rules || {};
    var byId = {};
    var state;

    for (var i = 0; i < story.steps.length; i++) {
      byId[story.steps[i].id] = story.steps[i];
    }

    function reset() {
      state = {
        d: 0,
        p: 0,
        tags: {},
        earlyBonus: 0,
        lateHesitations: 0,
        /** nodeId → 那个节点的记录 */
        nodes: {},
        /** 按发生顺序的全部记录，保留每一次的增量，回放和调试用 */
        order: [],
        last: null
      };
    }

    function optionOf(step, key) {
      var choices = step.choices || [];
      for (var i = 0; i < choices.length; i++) {
        if (choices[i].key === key) { return choices[i]; }
      }
      return null;
    }

    /**
     * 玩家在一个选择节点上做完了决定（或者没做）。
     *
     * input: { key, timedOut, elapsedMs, switches, dwell: {A: ms, …}, trace }
     *   key        点了哪一项；沉默超时时为 null
     *   timedOut   是不是沉默超时
     *
     * 返回 { next, record }。next 是接下来要去的步骤 id。
     */
    function resolveChoice(step, input) {
      var silence = step.silence || {};
      var timedOut = !!input.timedOut;
      var key = input.key;
      var branch = key;
      var delta;
      var tag;
      var next = step.next;

      if (timedOut) {
        if (silence.as) {
          /* 「视为B」：按 B 结算，走 B 的分支 */
          key = silence.as;
          branch = silence.as;
        } else {
          /* 自己的沉默分支，或直接进结局 */
          key = null;
          branch = 'S';
        }
      }

      var option = key ? optionOf(step, key) : null;

      if (option) {
        delta = option.vector || { d: 0, p: 0 };
        tag = option.tag || '';
      } else {
        delta = silence.vector || { d: 0, p: 0 };
        tag = silence.tag || '';
      }

      var elapsed = input.elapsedMs || 0;
      var switches = input.switches || 0;
      var forced = !timedOut && step.forceHesitate && step.forceHesitate.indexOf(key) >= 0;

      var hesitated = timedOut || forced ||
        elapsed > rules.hesitateMs ||
        switches >= rules.hesitateSwitches;

      var applied = { d: delta.d, p: delta.p };

      if (hesitated) {
        if (step.phase === 'late') {
          applied.d -= 1;
          state.lateHesitations++;
        } else if (state.earlyBonus < rules.earlyBonusCap) {
          applied.p += 1;
          state.earlyBonus++;
        }
      }

      state.d += applied.d;
      state.p += applied.p;
      if (tag) { state.tags[tag] = true; }

      var record = {
        nodeId: step.nodeId,
        phase: step.phase,
        key: key,
        branch: branch,
        timedOut: timedOut,
        hesitated: hesitated,
        elapsedMs: elapsed,
        switches: switches,
        dwell: input.dwell || {},
        delta: applied,
        tag: tag,
        d: state.d,
        p: state.p
      };

      state.nodes[step.nodeId] = record;
      state.order.push(record);
      state.last = record;

      if (timedOut && silence.ending) {
        next = 'ending-' + silence.ending;
      }

      return { next: next, record: record };
    }

    function termHolds(term) {
      var last = state.last;
      var value;

      switch (term.type) {
        case 'tag':
          value = !!state.tags[term.name];
          break;

        case 'dwelt':
          /* 「曾停留X未选」：在 X 上停得够久，最后走的却不是 X */
          var record = term.node ? state.nodes[term.node] : last;
          value = !!record && record.branch !== term.key &&
            (record.dwell[term.key] || 0) >= rules.dwellMinMs;
          break;

        case 'hesitated':
          value = !!last && last.hesitated;
          break;

        case 'silent':
          value = !!last && last.timedOut;
          break;

        case 'fasterThan':
          value = !!last && !last.timedOut && last.elapsedMs < term.ms;
          break;

        case 'switches':
          value = !!last && last.switches === term.eq;
          break;

        default:
          value = false;
          break;
      }

      return term.not ? !value : value;
    }

    function holds(terms) {
      for (var i = 0; i < terms.length; i++) {
        if (!termHolds(terms[i])) { return false; }
      }
      return true;
    }

    /** 按附录第四节的优先级算结局，返回 'A' … 'E'。 */
    function ending() {
      // 喵宇宙试玩判定：战报必得，另两枚锚点分别来自约定和雨夜。
      if (story.storyId === 'miao') {
        var picked = function (id) { return (state.nodes[id] || {}).key; };
        var final = state.nodes['N4-2'];
        if (final && (final.timedOut || final.key === 'B')) { return 'D'; }
        var anchors = [picked('N1-2'), picked('N3-1')].filter(function (key) {
          return key === 'A' || key === 'B';
        }).length;
        if (anchors === 0 || picked('N4-1') === 'B') { return 'C'; }
        return anchors === 2 ? 'A' : 'B';
      }
      var tags = rules.tags || {};
      var has = function (name) { return !!state.tags[name]; };
      var near = state.d >= rules.near;
      var equal = state.p >= rules.equal;

      if (state.lateHesitations >= rules.lateHesitationsForE) { return 'E'; }

      if (has(tags.lock) && has(tags.pet) && near) { return 'B'; }

      if (near && equal) {
        var formal = (tags.home || []).some(has);
        return (formal && !has(tags.pet)) ? 'A' : 'C';
      }

      if (near) { return 'B'; }
      if (equal) { return 'C'; }
      return 'D';
    }

    /**
     * 控制步（cond / jump / dispatch / judge）之后去哪。
     * 不是控制步就返回 undefined。
     */
    function next(step) {
      switch (step.type) {
        case 'jump':
          return step.next;

        case 'cond':
          return holds(step.when || []) ? step.next : step.elseNext;

        case 'dispatch':
          var record = state.nodes[step.nodeId];
          return record ? step.targets[record.branch] : undefined;

        case 'judge':
          return 'ending-' + ending();

        default:
          return undefined;
      }
    }

    function isControl(step) {
      return !!step && (step.type === 'jump' || step.type === 'cond' ||
        step.type === 'dispatch' || step.type === 'judge');
    }

    reset();

    return {
      rules: rules,
      reset: reset,
      resolveChoice: resolveChoice,
      next: next,
      isControl: isControl,
      ending: ending,
      lookup: function (id) { return byId[id] || null; },
      /** 读档：把存档时的状态（标签、向量、犹豫记录）原样装回来。 */
      load: function (saved) { reset(); for (var key in saved) { state[key] = saved[key]; } },
      get state() { return state; }
    };
  }

  var api = { create: create };

  root.VNEngine = api;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
