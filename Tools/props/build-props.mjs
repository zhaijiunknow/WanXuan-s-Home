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
  const cover = mat('ledger_cover', 0x5a3a2a);
  const paper = mat('ledger_paper', 0xf3ead6);
  const edge = mat('ledger_edge', 0xd9ccb0);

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
  g.add(box('page', 0.148, 0.0006, 0.208, mat('ledger_paper', 0xf3ead6), 0.074, 0));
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

/* ---------- 橡皮 ----------
   白色的块 + 蓝色纸套，一头磨圆了一点（用一个斜切的小块表示）。 */
function eraser() {
  const g = new THREE.Group();
  g.add(box('rubber', 0.046, 0.012, 0.020, mat('eraser_rubber', 0xf4f1ea)));
  g.add(box('sleeve', 0.026, 0.0128, 0.0208, mat('eraser_sleeve', 0x3f6fa8), 0.006, -0.0004));
  g.add(box('sleeve_band', 0.004, 0.0132, 0.0212, mat('eraser_band', 0xf1d27a), 0.006, -0.0006));
  return g;
}

/* ---------- 茶杯（汤吞）----------
   没有把手的直筒杯，八边形截面。茶汤是另一个文件。 */
// lift：杯子垫在一只木茶托上，杯身和茶汤都要抬高这么多。
const CUP = { rTop: 0.037, rBottom: 0.027, height: 0.074, wall: 0.004, foot: 0.006, sides: 16, lift: 0.007 };

function yunomiCup() {
  const g = new THREE.Group();
  const clay = mat('cup_clay', 0xe9e2d2);
  const glaze = mat('cup_glaze', 0x4f6f8a);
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

  // 木茶托。
  g.add(mesh('saucer', new THREE.CylinderGeometry(0.058, 0.050, CUP.lift, sides), mat('saucer_wood', 0x6b4a33), 0, CUP.lift / 2, 0));
  return g;
}

/** 茶汤：一片略低于杯沿的圆面。Unity 里按设置值改它的颜色。 */
function yunomiTea() {
  const g = new THREE.Group();
  const y = CUP.height - 0.012;
  const r = THREE.MathUtils.lerp(CUP.rBottom, CUP.rTop, y / CUP.height) - CUP.wall - 0.0004;
  g.add(mesh('tea', new THREE.CylinderGeometry(r, r, 0.001, CUP.sides), mat('tea_liquid', 0x9c7a3c), 0, CUP.lift + y, 0));
  return g;
}

/* ---------- 茶包 ----------
   一个扁袋 + 一根线 + 一张纸签。纸签的颜色区分是哪一种茶（= 哪一类设置），
   所以纸签单独一个材质，Unity 里每个茶包各改各的。 */
function teabag() {
  const g = new THREE.Group();
  // 第一版只有一个白色扁盒，俯视下读成"白方块"。现在加上能让人认出它的几样东西：
  // 透过滤纸看得见的茶叶、顶上折起来的那一道和订书钉、一张够大的纸签。
  g.add(box('bag', 0.050, 0.008, 0.060, mat('teabag_bag', 0xefe6d0)));
  g.add(box('leaves', 0.038, 0.0088, 0.042, mat('teabag_leaves', 0x7a5a2e), 0, 0, 0.004));
  g.add(box('fold', 0.050, 0.0094, 0.010, mat('teabag_fold', 0xd8cdb0), 0, 0, -0.027));
  g.add(box('staple', 0.012, 0.0100, 0.002, mat('teabag_staple', 0x9aa0a6), 0, 0, -0.027));
  g.add(box('string', 0.0016, 0.0016, 0.062, mat('teabag_string', 0xf5f0e4), 0, 0.004, -0.062));
  g.add(box('tag', 0.032, 0.0016, 0.038, mat('teabag_tag', 0xc94f3d), 0, 0.004, -0.110));
  g.add(box('tag_label', 0.022, 0.0018, 0.012, mat('teabag_label', 0xf5f0e4), 0, 0.004, -0.104));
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
  const paper = mat('teabag_bag', 0xefe6d0);
  const seam = mat('teabag_fold', 0xd8cdb0);

  g.add(box('rim', W, H, 0.0016, seam));
  g.add(box('pouch', W - 0.006, H - 0.011, T, paper, 0, 0.004));
  g.add(box('leaves', W - 0.011, (H - 0.011) * 0.58, T + 0.0008, mat('teabag_leaves', 0x7a5a2e), 0, 0.005));

  for (const y of [0.0008, 0.0022, H - 0.0050, H - 0.0036]) {
    g.add(box('crimp', W, 0.0007, 0.0026, seam, 0, y));
  }

  for (const side of [-1, 1]) {
    const corner = box('fold_corner', 0.011, 0.0016, 0.0032, paper, side * W * 0.33, H - 0.0046);
    corner.rotation.z = side * 0.62;
    g.add(corner);
  }

  g.add(box('staple', 0.006, 0.0012, 0.0044, mat('teabag_staple', 0x9aa0a6), 0, H - 0.0030));
  // 线只留 3 cm：再长的话，茶包完全提起时纸签会跑到镜头外面去。
  g.add(box('string', 0.0010, 0.030, 0.0010, mat('teabag_string', 0xf5f0e4), 0, H - 0.003));
  g.add(box('tag', 0.018, 0.022, 0.0012, mat('teabag_tag', 0xc94f3d), 0, H + 0.025));
  g.add(box('tag_label', 0.012, 0.005, 0.0016, mat('teabag_label', 0xf5f0e4), 0, H + 0.025 + 0.013));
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
    // three.js 内部存的是线性色；.mtl 里要写回 sRGB，否则 Unity 里整体偏暗。
    const c = material.color.clone().convertLinearToSRGB();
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
writeProp('eraser', eraser());
writeProp('yunomi_cup', yunomiCup());
writeProp('yunomi_tea', yunomiTea());
writeProp('teabag', teabag());
writeProp('teabag_hang', teabagHang());
