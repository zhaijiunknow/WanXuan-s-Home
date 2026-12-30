/* 把喵宇宙的简写格式转成共用编译器的输入。源文件不嵌工具标记，行号按原文计。 */
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('node:assert/strict');
const Fx = require('../fx-text.js');
const root = path.resolve(__dirname, '../..', '喵宇宙剧本');
// 这些旁白里的引语由林悠怡说，单独成步，表情也在她开口时切换。
const embedded = new Set([334,374,438,455,609,625,628,881,927]);
const read = file => fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
const nodes = ['', 'N0-1','N0-2','N1-1','N1-2','N2-1','N3-1','N4-1','N4-2'];
const chapters = ['半夜查水表','今日占领纲要','厨房征服哒！','记得你的，只有我','大家都一样'];
// 原文行 → 场景号、场景条、时段、日期。梦境沿用入睡当天。
const scenes = {
  1:['0-1','客厅与玄关','深夜',1], 84:['0-2','客厅','深夜',1],
  175:['1-1','卧室门口','清晨',2],226:['1-2','客厅','傍晚',2],300:['1-3','客厅','傍晚',3],
  383:['2-1','厨房','夜晚',4],486:['3-1','客厅','早晨',5],526:['3-2','书桌','午后',5],
  545:['3-3','客厅','雨夜',5],668:['4-1','梦境','深夜',5],788:['4-2','裂口','梦中',5],
  942:['5A-1','卧室','清晨',6],1010:['5B-1','卧室','清晨',6],1028:['5B-2','卧室','清晨',9],
  1065:['5C-1','裂口','深夜',5],1081:['5C-2','客厅','清晨',6],1130:['5D-1','梦境','深夜',5]
};
// 出场、退场与反应拍；在场时的下一句对白再切表情。星光和门外传来的声音不亮立绘。
const cues = {};
for (const [expression, numbers] of Object.entries({
  hidden:[3,53,63,71,76,78,170,180,226,300,385,646,652,934,944,1005,1012,1034,1057,1060,1071,1135,1137],
  surprised:[28,30,35,57,60,67,89,113,135,157,194,253,288,294,363,364,398,410,424,511,517,541,609,808,837,880,883,985],
  idle:[84,93,148,155,159,168,261,289,426,644,950,953,956,960,972,999,1054],
  neutral:[91,303,445,545,635,966],
  happy:[94,99,101,103,121,137,182,185,198,243,269,329,330,334,339,352,353,355,361,367,374,391,393,408,438,460,498,529,557,1037,1041,1046],
  angry:[144,213,215,219,221,230,232,236,307,311,434,514,520,566,605,987],
  sad:[372,373,407,447,455,493,563,568,570,574,575,579,585,586,591,613,628,793,810,870,873,878,884,904,976,1133],
  listen:[583,592,800,905,907,908,932],
  shy:[604,623,978],
  smile:[607,625,636,875,881,927,980],
  perfect:[1085]
})) { for (const line of numbers) cues[line] = expression; }

// 一次性动作，和能在读档时还原的景别、光线分开。相同动作有意用于两次呼应。
const gestures = {
  rush:[28,230,793], flinch:[30,37,60,157,253,307,410,424,562,800,837,985,993,1049],
  duck:[53,63,71,1005,1057,1060], peek:[84,999,1054], slip:[89,1037], boast:[91,182,243,303,334,391,559,566,1041],
  tilt:[363,880], nod:[351,355,367,438,607,875,960], avert:[372,447,568,577,604,635,810,884,974],
  laugh:[881], fade:[646,934,1071,1137], reach:[798,905], pull:[904], catch:[919,922,924],
  flicker:[332,796,951], rise:[950], shy:[987]
};
const gesturesByLine = new Map();
for (const [name, lines] of Object.entries(gestures)) {
  for (const line of lines) gesturesByLine.set(line, name);
}
// 用显示文字的前缀定位，改词时构建会提醒，不会把停顿留在半个词中间。
const beats = {
  30:['嘘——！',130], 362:['暗号就是',240], 586:['你有没有觉得，',210],
  592:['但记得你的，',320], 661:['“……',180], 879:['我想不...',380],
  908:['可要是你也觉得吵闹比清静好……',260], 960:['……噩梦征服……',170],
  1039:['最顶上那行进度，被红笔郑重改成：',280], 1156:['真是',220]
};
// 只给选中的短语落墨。原稿的 {波}、{慢} 留在外层，敲门已有整行敲击，不再叠弹跳。
const ink = {
  7:'{红|咚咚咚}！', 22:'{红|啪嗒}！', 30:'{红+敲|别开！}', 37:'{红|咚！咚！咚！}',
  58:'汪，汪！{金+敲|汪汪！}', 94:'{金|世界征服哒！}', 99:'{金+敲|世界征服哒！}',
  101:'{金|喵能力}', 121:'{红|《占领战报》}', 137:'{金|玄关征服哒！}',
  148:'{金|客厅征服哒！}', 159:'{金|洋文征服哒！}', 213:'{金|世界征服哒！}',
  243:'{金|装甲征服哒！}', 253:'{红+敲|它诈尸了！}', 332:'{蓝+亮|闪了一下}',
  355:'{金+敲|反悔是小狗！}', 362:'{金|我想不出来}', 363:'{金+敲|一左一右}',
  410:'{红|滋啦}', 460:'{金|厨房征服哒！}', 514:'{红+敲|还给我！！}', 529:'{红+重|红字加粗八十号}',
  562:'{蓝|闷雷}', 566:'{红+敲|才不怕！}', 592:'{蓝+亮|只有我这一个}',
  646:'{蓝+亮|蓝色四芒星光}', 651:'{蓝|星光}', 661:'{紫|累了吧？}', 740:'{紫|累了吧？}',
  742:'{紫|留在这里吧。}', 788:'{红|哐当！！！}', 796:'{蓝+亮|细碎的蓝光}',
  800:'{红+敲|别睡了——}', 806:'{紫|放手吧。}',
  // 假装忘词的前半句先不露底，停顿之后才接回当初暗号的颜色。
  879:'我想不...{金+敲|起来}。', 880:'{金+敲|一左一右}', 881:'你这{金|笨蛋}真忘了！',
  908:'抓紧我，{蓝+亮|回家了}。', 927:'{金|笨蛋宿主}',
  960:'{金|噩梦征服}', 974:'{划|占领全世界}', 980:'{金|宿主征服哒！}',
  983:'{红|另：这是我们的约定。}', 993:'{红|咚咚咚}！', 1016:'{蓝+亮|蓝色四芒星}',
  1030:'{红|啪嗒}！', 1039:'{红+敲|0.0002%}', 1041:'{金|世界征服哒！}', 1054:'{红|0.0002%}',
  1071:'{蓝+亮|细碎的蓝光}', 1114:'{紫|好不好呀？}', 1156:'真是一个{紫|好梦}。'
};

function applyInk(steps) {
  for (const [line, marked] of Object.entries(ink)) {
    const phrase = Fx.plain(marked);
    const hits = steps.filter(s => s.line === +line && s.content && s.content.includes(phrase));
    const problem = `第 ${line} 行的文字特效需要重新核对：${phrase}`;
    assert.equal(hits.length, 1, problem);
    const step = hits[0];
    assert.equal(step.content.indexOf(phrase), step.content.lastIndexOf(phrase), problem);
    const next = step.content.replace(phrase, () => marked);
    assert.equal(Fx.check(next), '', problem);
    assert.equal(Fx.plain(next), Fx.plain(step.content), problem);
    step.content = next;
  }
}
// 在标记剥离后的第一个对应字发声。敲门另随每个「咚」走，脚步在 Unity 跟随实际走位。
const sounds = [
  [16,'嘀、嘀、嘀','scan'], [22,'啪嗒','snap'], [24,'蹿出','dash'], [38,'嘀嘀嘀','scan'],
  [121,'《占领战报》','paper'], [178,'拍门声','pound'], [227,'拧开门','snap'], [234,'嘀','beep'],
  [296,'划拉','pencil'], [351,'一碰','tap'], [363,'一左一右','ears'], [379,'沙沙','pencil'],
  [410,'滋啦','sizzle'], [422,'啪','snap'], [474,'翻过去','paper'], [529,'红字加粗','tap'],
  [562,'闷雷','thunder'], [646,'蓝色四芒星','star'], [670,'我睁开','hush'], [788,'哐当','rift'],
  [867,'滋滋','sizzle'], [880,'一左一右','ears'], [927,'撞穿','rift'], [934,'彻底合拢','hush'],
  [974,'五个字上','strike'], [983,'红笔字','pencil'], [995,'嘀、嘀、嘀','scan'],
  [1016,'蓝色四芒星','star'], [1030,'啪嗒','snap'], [1032,'脚步声','dash'], [1037,'拍我胸口','paper'],
  [1039,'0.0002%','tap'], [1049,'敲门声','pound'], [1049,'嘀、嘀、嘀','scan'],
  [1071,'散成','scatter'], [1081,'瓷杯','cup'], [1133,'轻轻合拢','hush'], [1135,'轻轻合拢','hush']
];
function applySounds(steps) {
  for (const [line, anchor, name] of sounds) {
    const hits = steps.filter(s => s.line === line && s.content && Fx.plain(s.content).includes(anchor));
    const problem = `第 ${line} 行音效定位需要重新核对：${anchor}`;
    assert.equal(hits.length, 1, problem);
    const step = hits[0], text = Fx.plain(step.content);
    assert.equal(text.indexOf(anchor), text.lastIndexOf(anchor), problem);
    (step.sounds ||= []).push({at:text.indexOf(anchor) + 1, name});
  }
}
// 房间与造型都是持续状态。只在地点、时间或叙事视角发生变化时切换。
const blocking = [
  [1,'midnight','sister'], [20,'door','sister'], [84,'midnight','sister'],
  [175,'bed','origin'], [182,'morning','origin'], [226,'dusk','origin'], [300,'dusk','sister'],
  [383,'kitchen','lolita'], [486,'morning','origin'], [526,'desk','origin'],
  [545,'rain','sister'], [646,'star','sister'], [668,'dream','lolita'], [788,'rift','lolita'],
  [942,'bed','lolita'], [966,'sunny','sister'], [1005,'sunny-door','sister'],
  [1010,'bed','sister'], [1015,'empty','sister'],
  [1028,'bed','origin'], [1043,'morning','origin'], [1057,'morning-door','origin'],
  [1065,'rift','lolita'],
  [1081,'perfect','lolita'], [1130,'dream','lolita'], [1137,'hush','lolita']
];
// 每步都可单独读档。空曲名是刻意的留白，不是沿用上一段；第三列只压低音乐。
const score = [
  [1,'midnight'], [84,'campaign'], [160,'promise'], [175,'campaign'],
  [273,'promise'], [359,'promise',.48], [367,'promise'], [383,'campaign'],
  [470,'promise'], [486,'midnight'], [505,'campaign'], [526,'promise'],
  [545,'window'], [586,''], [602,'window'], [646,'window',.52],
  [668,'drift'], [788,'breach'], [870,''], [875,'promise'],
  [878,''], [881,'promise'], [883,'drift'], [899,'breach'], [905,'breach',.43],
  [918,'breach'], [932,''], [948,'home'], [992,'home',.31], [999,'home'],
  [1010,'window'], [1028,''], [1034,'campaign'], [1049,'campaign',.44], [1052,'campaign'],
  [1065,'drift'], [1081,'porcelain'], [1130,''], [1137,'drift'], [1151,'']
];
const endingMusic = {A:'home', B:'campaign', C:'porcelain', D:''};
// 同一条路，第一次急着反锁，结局已经习惯了。秒数同时给 Unity 走位和网页自动翻页用。
const walks = {20:4.1, 1005:5.2, 1057:4.4, 1060:5.2};
// 模型自带的 motion3；耳朵暗号单独演，不混入别的摇头动作。
const motions = {
  30:'surprise1', 35:'surprise2', 99:'happy4', 135:'happy8', 144:'angry5', 157:'angry2',
  182:'happy2', 213:'angry6', 232:'surprise4', 253:'surprise2', 307:'angry5', 339:'happy1',
  364:'surprise1', 367:'happy3', 393:'happy2', 424:'surprise2', 434:'angry6', 460:'happy4',
  511:'angry2', 514:'surprise4', 570:'sad3', 592:'sad2', 644:'sad1', 810:'sad4',
  878:'sad2', 881:'happy1', 908:'sad4', 980:'happy1', 987:'angry2', 1041:'happy8'
};
function direct(step, i) {
  const [,room,look] = blocking.findLast(([start]) => start <= i);
  step.room = room;
  const [,music,gain] = score.findLast(([start]) => start <= i);
  step.music = music;
  if (gain != null) step.musicGain = gain;
  if (walks[i]) step.walkSeconds = walks[i];
  step.look = 'yui-' + look;
  // 同一行可以拆成动作、引语、后续动作，避免整套动作演三遍。
  const speaking = !embedded.has(i) || step.type === 'dialogue';
  if (speaking && motions[i]) step.motion = motions[i];
  if (speaking && gesturesByLine.has(i)) step.gesture = gesturesByLine.get(i);
  if (i === 881 && !speaking) step.expression = 'smile';
  if (i === 927 && step.content.startsWith('她反扣')) step.effect = 'breakout';
  if (beats[i]) {
    const [prefix, ms] = beats[i];
    assert(Fx.plain(step.content).startsWith(prefix), `第 ${i} 行的停顿需要重新核对`);
    step.beat = {after:prefix.length, ms};
  }
  if ([7,37,993].includes(i)) step.effect = 'knock';
  if ([22,1030,788].includes(i)) step.effect = 'impact';
  if (i === 562) step.effect = 'thunder';
  if (i === 651) step.effect = 'wobble';
  if (i === 1071) step.effect = 'scatter';
  if (i >= 545 && i < 668) step.weather = 'rain';
  if (i >= 1016 && i < 1030) step.light = 'ember';
  if ((i >= 788 && i < 934) || (i >= 1065 && i < 1074)) step.rift = true;
  if (i >= 1081 && i < 1130) step.light = 'porcelain';
  if (i >= 1137) step.light = 'hush';
  if ((i >= 28 && i <= 35) || (i >= 359 && i <= 367) || (i >= 583 && i <= 596) || (i >= 798 && i <= 808) ||
      (i >= 870 && i <= 895) || (i >= 905 && i <= 910) || (i >= 950 && i <= 964)) step.shot = 'close';
  if (i === 84 || i === 86 || (i >= 999 && i < 1005) || (i >= 1054 && i < 1057)) step.shot = 'peek';
  if (i === 904 || i === 918 || i === 933) step.shot = 'far';
}

module.exports = function build(compile, defaults) {
  const src = ['', ...read(path.join(root,'剧本.txt')).split(/\r?\n/).map(s => s.trim())];
  const out = [], source = [], endings = {};
  let chapter = 0;
  for (let i = 1; i < src.length; i++) {
    const line = src[i];
    if (!line || /^【标签】/.test(line)) continue;
    const put = text => { out.push(text); source[out.length] = i; };
    const choice = line.match(/^【选项】N(\d+)/);
    if (choice) {
      const n = +choice[1];
      if (n === 6) put('【阶段】后期');
      put('【玩家选项】' + nodes[n]);
      const end = src.indexOf('【合流】', i);
      assert(end > i, `N${n} 缺少合流`);
      const block = src.slice(i+1, end);
      const labels = block.filter(s => /^[A-D]\./.test(s));
      labels.forEach(put);
      const tags = {};
      let key;
      for (const s of block) {
        if (s.startsWith('【分支 ')) key = s[4];
        if (s.startsWith('【标签】')) tags[key] = s.slice(4);
      }
      put('【向量】' + labels.map(s => s[0] + '：距离 0 姿态 0').join('｜'));
      put('【标签】' + labels.map(s => s[0] + '：' + (tags[s[0]] || '')).join('｜'));
      // N1 原稿仅标限时，试玩暂用 12 秒，超时按 C 接话。
      if (n === 1) put('【沉默】12秒 → 视为C');
      const timeout = block.find(s => s.startsWith('【沉默】'));
      if (timeout) put(timeout + '（标签：没有回应）');
      const first = block.findIndex(s => s.startsWith('【分支 '));
      assert(first >= 0 && block.slice(0, first).every(s => !s || labels.includes(s) || s === timeout));
      i += first;
      continue;
    }
    const title = /^(序章|第.章)：$/.test(line);
    const ending = line.match(/^结局分支 ([A-D])：《(.+)》$/);
    if (title) put(line + chapters[chapter++]);
    if (ending) { endings[ending[1]] = { title: ending[2], message: '喵宇宙 · 终' }; put(line); }
    if (scenes[i]) {
      const [id,place,time,day] = scenes[i];
      put(`${id}　${place}`); put(`【日期】第 ${day} 天`); put(`【场景】${place} / ${time}`);
    }
    if (title || ending) continue;
    if (embedded.has(i)) {
      const quote = line.match(/^([^“]+)“([^”]+)”([^“]*)$/);
      assert(quote, `第 ${i} 行嵌入对白已变更`);
      const [, before, text, after] = quote;
      put(before.replace(/：?$/, '：'));
      put('[林悠怡]' + text);
      if (after && after !== '。') put(after.replace(/^，/, '她'));
    } else put(line);
  }
  const result = compile(out.join('\n'), {
    endings, untimed:true, requiredTags:[],
    stage(step, index) {
      const i = source[index];
      step.line = i;
      // 每一步自带光效，读档直接落在选项上时也不用继承上一场的颜色。
      if (i >= 646 && i < 668) step.light = 'star';
      else if ((i >= 668 && i < 942) || (i >= 1065 && i < 1081) || i >= 1130) step.light = 'dream';
      else if (step.background === 'night') step.light = 'night';
      if (['林悠怡','陌生猫娘'].includes(step.speaker)) {
        step.expression = cues[i] || 'neutral';
      } else if (cues[i] && !embedded.has(i)) step.expression = cues[i];
      direct(step, i);
    }
  });
  assert(!result.errors.length, result.errors.join('\n'));
  applyInk(result.steps);
  applySounds(result.steps);
  for (const [line, expression] of Object.entries(cues)) {
    assert(result.steps.some(s => s.line === +line && s.expression === expression), `第 ${line} 行表情未命中`);
  }
  for (const [line, name] of gesturesByLine) {
    assert.equal(result.steps.filter(s => s.line === line && s.gesture === name).length, 1, `第 ${line} 行动作缺失或重复`);
  }
  for (const [line, name] of Object.entries(motions)) {
    assert.equal(result.steps.filter(s => s.line === +line && s.motion === name).length, 1, `第 ${line} 行模型动作缺失或重复`);
  }
  for (const step of result.steps) {
    if (step.type === 'end') step.music = endingMusic[step.endingKey];
    if (step.type === 'end') step.room = {A:'sunny-door', B:'morning-door', C:'perfect', D:'hush'}[step.endingKey];
  }
  for (const [id] of Object.values(scenes)) {
    assert(result.steps.some(s => s.type === 'marker' && s.id === id), `场景 ${id} 未生成`);
  }
  const {tags, ...rules} = defaults;
  return {version:2,storyId:'miao',storyTitle:'喵宇宙',rules,papers:[],steps:result.steps};
};
