/* ============================================================
   build-props.mjs —— 用 three.js 建素材包里没有的小物件，导出给 Unity
   ------------------------------------------------------------
   用法（在 Tools/props 目录下，第一次先 npm install）：

     node build-props.mjs

   产物写到 Assets/Models/Props/，每个物件一个 .obj + 一个 .mtl。

   为什么需要它：桌面菜单要用账簿（翻开的书）、橡皮、茶杯、茶包，
   而买来的两个素材包里只有合上的书、咖啡杯和铅笔。

   几条规矩：
     · 单位是米，Unity 导入时不用缩放。
     · 低多边形 + 平直着色（不共享顶点法线），和房间的画风一致。
     · 颜色写的就是画面上要的颜色：桌面是三渲二（WanXuan/Toon），亮面直接显示材质的颜色，不受灯光影响。
       同名材质以第一次出现时的颜色为准（见 mat），改颜色要把同名的几处一起改。
     · 物件的原点在它的底面中心，摆到桌面上时 y 直接填桌面高度。
     · 要单独动的部件单独成一个文件：
         yunomi_tea   茶汤。设置里的滑杆越满，茶色越深 —— 颜色由 Unity 那边改材质
         ledger_page  一张书页。翻书时绕它的左边缘（x = 0）转
   ============================================================ */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { OBJExporter } from 'three/examples/jsm/exporters/OBJExporter.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'Assets', 'Models', 'Props');

const materials = new Map();

/** 同名材质只建一次。颜色写进 .mtl，Unity 导入时会照着建材质。 */
function mat(name, hex) {
  if (!materials.has(name)) {
    materials.set(name, new THREE.MeshStandardMaterial({ name, color: hex }));
  }
  return materials.get(name);
}

/** 平直着色：拆掉共享顶点，法线按面重算。 */
function flat(geometry) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry;
  g.computeVertexNormals();
  return g;
}

function mesh(name, geometry, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(flat(geometry), material);
  m.name = name;
  m.position.set(x, y, z);
  return m;
}

function box(name, w, h, d, material, x = 0, y = 0, z = 0) {
  return mesh(name, new THREE.BoxGeometry(w, h, d), material, x, y + h / 2, z);
}

/* ---------- 账簿（翻开）----------
   两摞纸 + 封皮 + 书脊。左边那摞薄（刚开始记），右边厚。
   纸面留空：空白页和带插图的页由 Unity 那边在纸面上方贴图。 */
function ledger() {
  const g = new THREE.Group();
  const W = 0.15, D = 0.21;
  const cover = mat('ledger_cover', 0xc27e5c);
  const paper = mat('ledger_paper', 0xf6eedc);
  const edge = mat('ledger_edge', 0xe3d8bf);

  g.add(box('cover', W * 2 + 0.014, 0.004, D + 0.012, cover));
  g.add(box('spine', 0.012, 0.007, D + 0.012, cover));
  g.add(box('pages_left_edge', W, 0.006, D, edge, -W / 2 - 0.003, 0.004));
  g.add(box('pages_left', W - 0.002, 0.001, D - 0.002, paper, -W / 2 - 0.003, 0.010));
  g.add(box('pages_right_edge', W, 0.012, D, edge, W / 2 + 0.003, 0.004));
  g.add(box('pages_right', W - 0.002, 0.001, D - 0.002, paper, W / 2 + 0.003, 0.016));
  g.add(box('ribbon', 0.006, 0.0006, D * 0.62, mat('ledger_ribbon', 0xa8442e), 0.02, 0.0172, D * 0.2));
  return g;
}

/* ---------- 一张书页 ----------
   左边缘在 x = 0，往 +x 伸出去。翻页 = 绕 z 轴转 180 度。 */
function ledgerPage() {
  const g = new THREE.Group();
  g.add(box('page', 0.148, 0.0006, 0.208, mat('ledger_paper', 0xf6eedc), 0.074, 0));
  return g;
}

/* ---------- 笔记本（合着的；封面和内页能一页页翻开）----------
   拆成三个模型，在 Unity 里拼起来（怎么拼见 Assets/Scripts/Editor/DeskLayoutBuilder.cs）：
     book_back    封底、书芯（一层层的纸边）、书脊、书签带，和翻开后的右页（带横线）。原点在书脊贴着桌面的那条线的中点
     book_cover   封面：布包的书脊边和两个外角、压出来的标题框、里面那一面的衬纸。原点在它靠书脊那条边的中点、厚度的正中
     book_leaf    一张内页，两面都有横线。原点同上
   书往 +x 方向摊开（读的人的右手边），+z 是页面的上方。
   ⚠ Unity 导入 OBJ 时会把 x 取反，所以下面的 x 都是按"取反之后才对"写的：书在这里是往 -x 伸的。

   内页翻动时会弯（Assets/Scripts/UI/PaperSheet.cs 在运行时改它的顶点），所以 book_leaf 切成了一张网格：
   沿宽度切得密（段数太少弯起来会有折角），沿深度每一行横线一格。
   纸面上的线必须压在这张网格的格线上、折点也和网格对齐（见 ruling）：纸弯起来、拧起来之后，
   只有格线上的点是纸面和线都算得一样的，线画在格子中间会一截一截地陷进纸里。 */
const TEN_FLIP = 1;     // 硬币背面的"10"如果在 Unity 里读成了"01"，把它改成 -1

const BOOK = { w: 0.154, d: 0.214, cover: 0.003, block: 0.012, leaf: 0.0005 };
const PAGE = { w: BOOK.w - 0.006, d: BOOK.d - 0.008, gap: 0.001, segments: 20, rows: 15 };     // 纸页的宽、深、离书脊多远、沿宽度切几段、沿深度切几行

/** 平放的一个棱柱：底面是 points（[x, z] 的一圈），从 y 往上长 h。 */
function prism(name, points, h, material, y) {
  const shape = new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, -z)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
  geometry.rotateX(-Math.PI / 2);
  return mesh(name, geometry, material, 0, y, 0);
}

/**
 * 纸面上的横线和一条竖的页边线，画在高度 y 的那个面上。
 * face = 1 是朝上的那一面，-1 是朝下的那一面（翻过去之后它朝上，页边线换到另一侧）。
 * 横线在网格的第 2 行到倒数第 1 行，从第 1 段画到倒数第 1 段；竖线压在第 3 段的格线上。
 * bends：这张纸会不会弯。会弯的话横线要和纸切在同样的位置上。
 */
function ruling(g, y, face, bends) {
  const strip = (w, d, seg) => new THREE.PlaneGeometry(w, d, seg, 1).rotateX(-face * Math.PI / 2);
  const lift = 0.00012 * face;
  const cut = PAGE.w / PAGE.segments;
  const from = PAGE.gap + cut, to = PAGE.gap + PAGE.w - cut, segments = bends ? PAGE.segments - 2 : 1;

  for (let row = 2; row < PAGE.rows; row++) {
    g.add(mesh('rule', strip(to - from, 0.0008, segments), mat('ledger_rule', 0xb3c6d0), -(from + to) / 2, y + lift, PAGE.d / 2 - row * PAGE.d / PAGE.rows));
  }

  const margin = PAGE.gap + cut * (face > 0 ? 3 : PAGE.segments - 3);
  g.add(mesh('margin', strip(0.0007, PAGE.d - 0.012, 1), mat('ledger_margin', 0xe3a59a), -margin, y + lift * 1.5, 0));
}

function bookBack() {
  const g = new THREE.Group();
  const cover = mat('ledger_cover', 0xc27e5c);

  g.add(box('back_cover', BOOK.w, BOOK.cover, BOOK.d, cover, -BOOK.w / 2, 0));

  // 书芯：一毫米一层，两种纸色交替，每层缩进一点点不一样的量 —— 从侧面看是一沓纸，不是一块砖。
  const layers = 12, insets = [0, 0.0006, 0.0002, 0.0008, 0.0003, 0.0005, 0.0001, 0.0007, 0.0004, 0.0002, 0.0006, 0];
  for (let i = 0; i < layers; i++) {
    const w = PAGE.w - insets[i], tone = i % 2 ? mat('ledger_edge2', 0xd3c6a8) : mat('ledger_edge', 0xe3d8bf);
    g.add(box('block', w, BOOK.block / layers, PAGE.d - insets[i] * 2, tone, -w / 2 - PAGE.gap, BOOK.cover + i * BOOK.block / layers));
  }

  // 翻开后的右页。
  const top = BOOK.cover + BOOK.block;
  g.add(box('block_top', PAGE.w - 0.002, 0.0004, PAGE.d - 0.002, mat('ledger_paper', 0xf6eedc), -(PAGE.w - 0.002) / 2 - PAGE.gap - 0.001, top));
  ruling(g, top + 0.0004, 1, false);

  g.add(box('spine', 0.004, 0.011, BOOK.d, cover, 0.002, 0));

  // 书签带：夹在右页靠书脊的地方，下端从书的下沿垂到桌面上。
  const ribbon = mat('book_ribbon', 0xd2503f);
  const ribbonX = -(PAGE.gap + 0.008), exit = -PAGE.d / 2 + 0.002, rise = top + 0.0004, reach = 0.026;
  g.add(mesh('ribbon', new THREE.PlaneGeometry(0.0035, PAGE.d - 0.004).rotateX(-Math.PI / 2), ribbon, ribbonX, rise + 0.0003, 0.001));      // 贴在纸面上的那一段只有一个面，理由同照片
  const tail = mesh('ribbon_tail', new THREE.BoxGeometry(0.0035, 0.0003, Math.hypot(reach, rise)), ribbon, ribbonX, rise / 2 + 0.0003, exit - reach / 2);
  tail.rotation.x = -Math.atan2(rise, reach);
  g.add(tail);
  return g;
}

function bookCover() {
  const g = new THREE.Group();
  const cloth = mat('ledger_band', 0x8c5540);

  g.add(box('cover', BOOK.w, BOOK.cover, BOOK.d, mat('ledger_cover', 0xc27e5c), -BOOK.w / 2, -BOOK.cover / 2));
  g.add(box('band', 0.014, 0.0006, BOOK.d, cloth, -0.007, BOOK.cover / 2));

  // 两个外角包着布，上下各高出封面一点。
  for (const side of [1, -1]) {
    const z = side * BOOK.d / 2;
    g.add(prism('corner', [[-BOOK.w, z], [-BOOK.w + 0.017, z], [-BOOK.w, z - side * 0.017]], BOOK.cover + 0.0008, cloth, -BOOK.cover / 2 - 0.0004));
  }

  // 标题直接烫在封面上（字是 Unity 里的 3D 文字），这里只做一圈压出来的细框，不贴签条。
  for (const z of [0.0475 - 0.026, 0.0475 + 0.026]) { g.add(box('frame_h', 0.108, 0.0005, 0.0016, cloth, -0.077, BOOK.cover / 2, z)); }
  for (const x of [-0.077 - 0.054, -0.077 + 0.054]) { g.add(box('frame_v', 0.0016, 0.0005, 0.0536, cloth, x, BOOK.cover / 2, 0.0475)); }

  // 里面那一面的衬纸：翻开后在左页四周露出一圈。
  g.add(box('endpaper', BOOK.w - 0.005, 0.0003, BOOK.d - 0.006, mat('ledger_endpaper', 0xe9dcc0), -(BOOK.w - 0.005) / 2 - 0.0005, -BOOK.cover / 2 - 0.0003));
  return g;
}

function bookLeaf() {
  const g = new THREE.Group();

  // 只有正反两个面，没有四周的窄边：纸只有半毫米厚，窄边在画面里不到一个像素宽，
  // 而朝着镜头的竖面在这个场景里是背光的（近乎黑），纸一动，边上就是一串闪烁的黑点。
  for (const face of [1, -1]) {
    const side = new THREE.PlaneGeometry(PAGE.w, PAGE.d, PAGE.segments, PAGE.rows).rotateX(-face * Math.PI / 2);
    g.add(mesh('leaf', side, mat('ledger_paper', 0xf6eedc), -PAGE.w / 2 - PAGE.gap, face * BOOK.leaf / 2, 0));
  }

  ruling(g, BOOK.leaf / 2, 1, true);
  ruling(g, -BOOK.leaf / 2, -1, true);
  return g;
}

/* ---------- 存档页上的东西 ---------- */

/** 一张贴在页面上的照片：白边 + 画面。画面的贴图由 Unity 在运行时换成存档的截图。
    只有朝上的两个面，没有侧边：照片只有半毫米厚，侧边在画面里不到一个像素，描边会把它描成一串断断续续的点。 */
function photo() {
  const g = new THREE.Group();
  const flatFace = (w, d) => new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2);
  g.add(mesh('border', flatFace(0.118, 0.072), mat('photo_border', 0xfbf8ee), 0, 0.0005, 0));
  g.add(mesh('picture', flatFace(0.110, 0.062), mat('photo_picture', 0xc9c5ba), 0, 0.0009, 0.002));
  return g;
}

/** 翻页的小箭头：一个平放的三角。现在没有场景在用 —— 翻页的按钮改成了卷起的页角（Assets/Scripts/UI/PageCorner.cs）。 */
function pageArrow() {
  const g = new THREE.Group();
  g.add(mesh('arrow', new THREE.CylinderGeometry(0.011, 0.011, 0.0008, 3), mat('mark_ink', 0x8a4a2a), 0, 0.0004, 0));
  return g;
}

/* ---------- 账簿左页上的"插图" ----------
   有存档时才出现：那一页是记过东西的。画的是一栋小房子。
   原点在图的正中、贴着纸面；+z 是纸的上方（离看的人远的那一边）。 */
function ledgerMark() {
  const g = new THREE.Group();
  const ink = mat('mark_ink', 0x8a4a2a);

  g.add(box('frame', 0.104, 0.0006, 0.078, ink));
  g.add(box('ground', 0.096, 0.0010, 0.070, mat('mark_paper', 0xf6eeda)));
  g.add(box('house', 0.034, 0.0016, 0.022, ink, 0, 0, -0.012));

  // 屋顶：一个三棱柱，平放，尖朝 +z（纸的上方）。
  const roof = mesh('roof', new THREE.CylinderGeometry(0.027, 0.027, 0.0016, 3), ink, 0, 0.0008, 0.0085);
  roof.scale.set(1, 1, 0.62);
  g.add(roof);

  g.add(box('door', 0.008, 0.0020, 0.012, mat('mark_paper', 0xf6eeda), 0.006, 0, -0.017));
  g.add(box('line', 0.070, 0.0016, 0.0024, ink, 0, 0, -0.026));
  return g;
}

/* ---------- 桌上的小玩意 ----------
   不是菜单项，只为了好玩：点了有反应（逻辑在 Assets/Scripts/UI/Toy*.cs，摆放在 DeskLayoutBuilder.cs）。
   有正面的东西，正面都朝 -z：DeskLayoutBuilder 把它们转到朝着镜头。 */

/** 不倒翁。底是半径 DARUMA_R 的球面（ToyDaruma.cs 按这个半径让它在桌面上滚着晃）。只点了一只眼睛：愿望还没实现。 */
const DARUMA_R = 0.027;

function daruma() {
  const g = new THREE.Group();
  const profile = [[0, 0], [0.0118, 0.0027], [0.021, 0.010], [0.0262, 0.0205], [0.027, 0.030], [0.0252, 0.042], [0.0205, 0.053], [0.012, 0.061], [0, 0.064]]
    .map(([r, y]) => new THREE.Vector2(r, y));
  g.add(mesh('body', new THREE.LatheGeometry(profile, 12), mat('daruma_red', 0xd9432f)));

  // 脸：一块凸出来的米色。
  const face = mesh('face', new THREE.SphereGeometry(0.0195, 10, 6), mat('daruma_face', 0xf6e9cf), 0, 0.0405, -0.0180);
  face.scale.set(1, 0.9, 0.5);
  g.add(face);

  // 两只大白眼，只有一只点了眼珠；两道粗眉。从桌面菜单的机位看它只有几十个像素高，画细了就糊成一团。
  for (const side of [1, -1]) {
    const eye = mesh('eye', new THREE.SphereGeometry(0.0058, 8, 5), mat('daruma_eye', 0xffffff), side * 0.0078, 0.0420, -0.0262);
    eye.scale.set(1, 1, 0.4);
    g.add(eye);

    const brow = box('brow', 0.0115, 0.0026, 0.0014, mat('daruma_ink', 0x2a211b), side * 0.0080, 0.0492, -0.0262);
    brow.rotation.z = side * 0.30;
    g.add(brow);
  }

  const pupil = mesh('pupil', new THREE.SphereGeometry(0.0031, 6, 4), mat('daruma_ink', 0x2a211b), 0.0078, 0.0416, -0.0282);
  pupil.scale.set(1, 1, 0.4);
  g.add(pupil);

  g.add(box('belly', 0.0065, 0.015, 0.0016, mat('daruma_gold', 0xecc050), 0, 0.011, -0.0262));
  return g;
}

/** 十日元硬币。原点在正中（要在空中翻）。正面一栋房子，背面是"10"。 */
const COIN = { r: 0.014, h: 0.0018 };

function coin() {
  const g = new THREE.Group();
  const relief = mat('coin_relief', 0xf3d290);
  const top = COIN.h / 2;

  g.add(mesh('coin', new THREE.CylinderGeometry(COIN.r, COIN.r, COIN.h, 18), mat('coin_bronze', 0xc88c4c)));

  // 正面（朝上）：一圈边、一栋房子。
  g.add(mesh('rim', new THREE.RingGeometry(COIN.r - 0.0016, COIN.r - 0.0006, 18).rotateX(-Math.PI / 2), relief, 0, top + 0.00012, 0));
  g.add(box('house', 0.0095, 0.0005, 0.0048, relief, 0, top, -0.0030));
  g.add(prism('roof', [[-0.0068, -0.0004], [0.0068, -0.0004], [0, 0.0052]], 0.0005, relief, top));
  g.add(box('door', 0.0022, 0.0007, 0.0030, mat('coin_bronze', 0xc88c4c), 0, top, -0.0039));

  // 背面（朝下）：一圈边、"10"。
  const under = (geometry) => geometry.rotateX(Math.PI / 2);
  g.add(mesh('rim', under(new THREE.RingGeometry(COIN.r - 0.0016, COIN.r - 0.0006, 18)), relief, 0, -top - 0.00012, 0));
  g.add(mesh('zero', under(new THREE.RingGeometry(0.0021, 0.0034, 12)), relief, TEN_FLIP * 0.0030, -top - 0.00012, 0));
  g.add(mesh('one', under(new THREE.PlaneGeometry(0.0014, 0.0068)), relief, -TEN_FLIP * 0.0038, -top - 0.00012, 0));
  return g;
}

/** 印章：一截木头，印面那头染着朱红。原点在印面的正中。 */
function hanko() {
  const g = new THREE.Group();
  g.add(mesh('tip', new THREE.CylinderGeometry(0.0066, 0.0066, 0.005, 10), mat('hanko_red', 0xcf3d2f), 0, 0.0025, 0));
  g.add(mesh('body', new THREE.CylinderGeometry(0.0064, 0.0064, 0.050, 10), mat('hanko_wood', 0xead2a6), 0, 0.030, 0));
  g.add(mesh('cap', new THREE.CylinderGeometry(0.0046, 0.0064, 0.003, 10), mat('hanko_wood', 0xead2a6), 0, 0.0565, 0));
  g.add(box('front', 0.0022, 0.0022, 0.0008, mat('hanko_red', 0xcf3d2f), 0, 0.044, -0.0064));       // 哪边是正面的记号
  return g;
}

/** 印泥：一只扁圆盒，里面一块朱红的印泥。印泥的面在 INK_PAD_TOP 的高度。 */
const INK_PAD_TOP = 0.0105;

function inkPad() {
  const g = new THREE.Group();
  const wall = [[0.027, 0], [0.027, 0.012], [0.0245, 0.012], [0.0245, 0.004], [0, 0.004]].map(([r, y]) => new THREE.Vector2(r, y));
  g.add(mesh('case', new THREE.LatheGeometry(wall, 14), mat('inkpad_case', 0x4a403a)));
  g.add(mesh('pad', new THREE.CylinderGeometry(0.0243, 0.0243, INK_PAD_TOP - 0.004, 14), mat('inkpad_red', 0xd0402f), 0, (INK_PAD_TOP + 0.004) / 2, 0));
  return g;
}

/** 便签本：一沓纸，上沿一道封边。最上面那一张是单独的 memo_sheet（盖满了会被抽走）。 */
const MEMO = { w: 0.066, d: 0.092, h: 0.005, sheet: 0.0003 };

function memoPad() {
  const g = new THREE.Group();
  g.add(box('stack', MEMO.w, MEMO.h, MEMO.d, mat('ledger_edge', 0xe3d8bf)));
  g.add(box('top', MEMO.w - 0.001, 0.0002, MEMO.d - 0.001, mat('ledger_paper', 0xf6eedc), 0, MEMO.h));
  g.add(box('binding', MEMO.w + 0.001, MEMO.h + 0.0008, 0.008, mat('memo_binding', 0x7fb0cc), 0, 0, MEMO.d / 2 - 0.004));
  return g;
}

function memoSheet() {
  const g = new THREE.Group();
  g.add(box('sheet', MEMO.w - 0.001, MEMO.sheet, MEMO.d - 0.0095, mat('ledger_paper', 0xf6eedc), 0, 0, -0.0042));
  return g;
}

/** 盖在纸上的印：一个朱红的圈（圈里的字是 Unity 里的 3D 文字）。原点在圈心，贴着纸面。 */
function sealMark() {
  const g = new THREE.Group();
  g.add(mesh('ring', new THREE.RingGeometry(0.0064, 0.0078, 18).rotateX(-Math.PI / 2), mat('seal_red', 0xc0392b), 0, 0.00012, 0));
  return g;
}

/* ---------- 橡皮 ----------
   白色的块 + 蓝色纸套，一头磨圆了一点（用一个斜切的小块表示）。 */
function eraser() {
  const g = new THREE.Group();
  g.add(box('rubber', 0.046, 0.012, 0.020, mat('eraser_rubber', 0xf8f6f0)));
  g.add(box('sleeve', 0.026, 0.0128, 0.0208, mat('eraser_sleeve', 0x7fb0dc), 0.006, -0.0004));
  g.add(box('sleeve_band', 0.004, 0.0132, 0.0212, mat('eraser_band', 0xf6e08e), 0.006, -0.0006));
  return g;
}

/* ---------- 茶杯（汤吞）----------
   没有把手的直筒杯，八边形截面。茶汤是另一个文件。 */
// lift：杯子垫在一只木茶托上，杯身和茶汤都要抬高这么多。
const CUP = { rTop: 0.037, rBottom: 0.027, height: 0.074, wall: 0.004, foot: 0.006, sides: 16, lift: 0.007 };

function yunomiCup() {
  const g = new THREE.Group();
  const clay = mat('cup_clay', 0xf4efe4);
  const glaze = mat('cup_glaze', 0x8fb3cc);
  const { rTop, rBottom, height, wall, foot, sides } = CUP;

  // 杯身的剖面：外壁往上，翻过杯沿，沿内壁往下到杯底。
  const profile = [
    new THREE.Vector2(rBottom - 0.006, 0),
    new THREE.Vector2(rBottom - 0.004, foot),
    new THREE.Vector2(rBottom, foot),
    new THREE.Vector2(rTop, height),
    new THREE.Vector2(rTop - wall, height),
    new THREE.Vector2(rBottom - wall, foot + wall),
    new THREE.Vector2(0, foot + wall)
  ];
  g.add(mesh('cup', new THREE.LatheGeometry(profile, sides), clay, 0, CUP.lift, 0));

  // 杯身下半截一整圈釉色（第一版只有杯沿下一条细带，远看读不出是茶杯）。
  const rMid = THREE.MathUtils.lerp(rBottom, rTop, 0.55);
  const band = new THREE.CylinderGeometry(rMid + 0.0007, rBottom + 0.0007, (height - foot) * 0.55, sides, 1, true);
  g.add(mesh('band', band, glaze, 0, CUP.lift + foot + (height - foot) * 0.275, 0));
  return g;
}

/** 木茶托。单独一个模型：喝茶时端起来的只有杯子，茶托留在桌上。 */
function yunomiSaucer() {
  const g = new THREE.Group();
  g.add(mesh('saucer', new THREE.CylinderGeometry(0.058, 0.050, CUP.lift, CUP.sides), mat('saucer_wood', 0xb58a63), 0, CUP.lift / 2, 0));
  return g;
}

/** 茶汤：一片略低于杯沿的圆面。Unity 里按设置值改它的颜色。 */
function yunomiTea() {
  const g = new THREE.Group();
  const y = CUP.height - 0.012;
  const r = THREE.MathUtils.lerp(CUP.rBottom, CUP.rTop, y / CUP.height) - CUP.wall - 0.0004;
  g.add(mesh('tea', new THREE.CylinderGeometry(r, r, 0.001, CUP.sides), mat('tea_liquid', 0xc8873f), 0, CUP.lift + y, 0));
  return g;
}

/* ---------- 茶包 ----------
   一个扁袋 + 一根线 + 一张纸签。纸签的颜色区分是哪一种茶（= 哪一类设置），
   所以纸签单独一个材质，Unity 里每个茶包各改各的。 */
function teabag() {
  const g = new THREE.Group();
  // 第一版只有一个白色扁盒，俯视下读成"白方块"。现在加上能让人认出它的几样东西：
  // 透过滤纸看得见的茶叶、顶上折起来的那一道和订书钉、一张够大的纸签。
  g.add(box('bag', 0.050, 0.008, 0.060, mat('teabag_bag', 0xf6f1e4)));
  g.add(box('leaves', 0.038, 0.0088, 0.042, mat('teabag_leaves', 0xb89a6a), 0, 0, 0.004));
  g.add(box('fold', 0.050, 0.0094, 0.010, mat('teabag_fold', 0xe6dfcc), 0, 0, -0.027));
  g.add(box('staple', 0.012, 0.0100, 0.002, mat('teabag_staple', 0xc4c9cd), 0, 0, -0.027));
  g.add(box('string', 0.0016, 0.0016, 0.062, mat('teabag_string', 0xf8f5ee), 0, 0.004, -0.062));
  g.add(box('tag', 0.032, 0.0016, 0.038, mat('teabag_tag', 0xd9604c), 0, 0.004, -0.110));
  g.add(box('tag_label', 0.022, 0.0018, 0.012, mat('teabag_label', 0xf8f5ee), 0, 0.004, -0.104));
  return g;
}

/* ---------- 吊着的茶包（设置页用的就是这一个）----------
   竖着的：袋子在下，线往上，纸签在线的顶端。原点在袋子底边的中点，
   所以 Unity 里只改它的 y 就是"提起 / 浸下去"。 */
function teabagHang() {
  const g = new THREE.Group();
  // 第一版 4.4 × 5.2 cm，放在口径 7 cm 的杯子上方显得太大，而且只是一个扁盒。
  // 现在按真实茶包的比例缩小，并拆成：压边、鼓起来的袋身、沉在下半截的茶叶、
  // 上下两道压纹、顶上折进去的两个角、订书钉、细线、小纸签。
  const W = 0.030, H = 0.036, T = 0.008;
  const paper = mat('teabag_bag', 0xf6f1e4);
  const seam = mat('teabag_fold', 0xe6dfcc);

  g.add(box('rim', W, H, 0.0016, seam));
  g.add(box('pouch', W - 0.006, H - 0.011, T, paper, 0, 0.004));
  g.add(box('leaves', W - 0.011, (H - 0.011) * 0.58, T + 0.0008, mat('teabag_leaves', 0xb89a6a), 0, 0.005));

  for (const y of [0.0008, 0.0022, H - 0.0050, H - 0.0036]) {
    g.add(box('crimp', W, 0.0007, 0.0026, seam, 0, y));
  }

  for (const side of [-1, 1]) {
    const corner = box('fold_corner', 0.011, 0.0016, 0.0032, paper, side * W * 0.33, H - 0.0046);
    corner.rotation.z = side * 0.62;
    g.add(corner);
  }

  g.add(box('staple', 0.006, 0.0012, 0.0044, mat('teabag_staple', 0xc4c9cd), 0, H - 0.0030));
  // 线只留 3 cm：再长的话，茶包完全提起时纸签会跑到镜头外面去。
  g.add(box('string', 0.0010, 0.030, 0.0010, mat('teabag_string', 0xf8f5ee), 0, H - 0.003));
  g.add(box('tag', 0.018, 0.022, 0.0012, mat('teabag_tag', 0xd9604c), 0, H + 0.025));
  g.add(box('tag_label', 0.012, 0.005, 0.0016, mat('teabag_label', 0xf8f5ee), 0, H + 0.025 + 0.013));
  return g;
}

/* ---------- 导出 ---------- */

function writeProp(name, group) {
  group.updateMatrixWorld(true);

  const used = new Map();
  group.traverse((o) => { if (o.isMesh) { used.set(o.material.name, o.material); } });

  const obj = '# 由 Tools/props/build-props.mjs 生成，不要手改。\nmtllib ' + name + '.mtl\n' +
    new OBJExporter().parse(group);

  let mtl = '# 由 Tools/props/build-props.mjs 生成，不要手改。\n';
  for (const [key, material] of used) {
    // 写线性色：Unity 导入 .mtl 时会把它当线性值再转成 sRGB，转完正好是上面 mat() 里写的那个十六进制颜色。
    // （以前这里先转回了 sRGB，Unity 再转一次，所有颜色都比写的浅一大截。）
    const c = material.color;
    mtl += `\nnewmtl ${key}\nKd ${c.r.toFixed(4)} ${c.g.toFixed(4)} ${c.b.toFixed(4)}\nKa 0 0 0\nKs 0 0 0\nd 1\nillum 1\n`;
  }

  fs.writeFileSync(path.join(OUT, name + '.obj'), obj);
  fs.writeFileSync(path.join(OUT, name + '.mtl'), mtl);

  const box3 = new THREE.Box3().setFromObject(group);
  const size = box3.getSize(new THREE.Vector3());
  let triangles = 0;
  group.traverse((o) => { if (o.isMesh) { triangles += o.geometry.attributes.position.count / 3; } });

  console.log(`  ${name.padEnd(12)} ${triangles.toString().padStart(4)} 面   ` +
    `${(size.x * 100).toFixed(1)} × ${(size.y * 100).toFixed(1)} × ${(size.z * 100).toFixed(1)} cm   底面 y=${box3.min.y.toFixed(4)}`);
}

fs.mkdirSync(OUT, { recursive: true });
console.log('写入 ' + OUT);

writeProp('ledger', ledger());
writeProp('ledger_page', ledgerPage());
writeProp('ledger_mark', ledgerMark());
writeProp('book_back', bookBack());
writeProp('book_cover', bookCover());
writeProp('book_leaf', bookLeaf());
writeProp('photo', photo());
writeProp('page_arrow', pageArrow());
writeProp('eraser', eraser());
writeProp('daruma', daruma());
writeProp('coin', coin());
writeProp('hanko', hanko());
writeProp('ink_pad', inkPad());
writeProp('memo_pad', memoPad());
writeProp('memo_sheet', memoSheet());
writeProp('seal_mark', sealMark());
writeProp('yunomi_cup', yunomiCup());
writeProp('yunomi_tea', yunomiTea());
writeProp('yunomi_saucer', yunomiSaucer());
writeProp('teabag', teabag());
writeProp('teabag_hang', teabagHang());
