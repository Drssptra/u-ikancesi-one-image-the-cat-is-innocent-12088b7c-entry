// One Image: The Cat Is Innocent
// A prim, haloed cat sits in perfect composure beside an overturned goldfish
// bowl. A trail of wet pawprints leads from the puddle straight to its paws,
// and the unharmed goldfish stares at it from the water. No caption needed.
//
// Deterministic, dependency-free: shapes are signed-distance fields painted
// in order with analytic anti-aliasing, then encoded as a PNG by hand.

import { deflateSync } from "node:zlib";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const W = 1024;
const H = 1024;
const px = new Uint8Array(W * H * 3);

type RGB = [number, number, number];
const hex = (s: string): RGB => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];

// ---- painter: each shape is a signed-distance function over its bbox ----
type SDF = (x: number, y: number) => number;

function paint(sdf: SDF, x0: number, y0: number, x1: number, y1: number, c: RGB, alpha = 1) {
  const ix0 = Math.max(0, Math.floor(x0));
  const iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(W - 1, Math.ceil(x1));
  const iy1 = Math.min(H - 1, Math.ceil(y1));
  for (let y = iy0; y <= iy1; y++) {
    for (let x = ix0; x <= ix1; x++) {
      const d = sdf(x + 0.5, y + 0.5);
      let a = 0.5 - d;
      if (a <= 0) continue;
      if (a > 1) a = 1;
      a *= alpha;
      const i = (y * W + x) * 3;
      px[i] = px[i] + (c[0] - px[i]) * a;
      px[i + 1] = px[i + 1] + (c[1] - px[i + 1]) * a;
      px[i + 2] = px[i + 2] + (c[2] - px[i + 2]) * a;
    }
  }
}

function ellipse(cx: number, cy: number, rx: number, ry: number, c: RGB, rot = 0, alpha = 1) {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const r = Math.max(rx, ry) + 2;
  paint(
    (x, y) => {
      const dx = x - cx;
      const dy = y - cy;
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      return (Math.sqrt(u * u + v * v) - 1) * Math.min(rx, ry);
    },
    cx - r, cy - r, cx + r, cy + r, c, alpha,
  );
}

function ring(cx: number, cy: number, rx: number, ry: number, thick: number, c: RGB, rot = 0, alpha = 1) {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const r = Math.max(rx, ry) + thick + 2;
  paint(
    (x, y) => {
      const dx = x - cx;
      const dy = y - cy;
      const u = (dx * cos + dy * sin) / rx;
      const v = (-dx * sin + dy * cos) / ry;
      return Math.abs(Math.sqrt(u * u + v * v) - 1) * Math.min(rx, ry) - thick / 2;
    },
    cx - r, cy - r, cx + r, cy + r, c, alpha,
  );
}

function rect(x: number, y: number, w: number, h: number, rad: number, c: RGB, alpha = 1) {
  paint(
    (pxx, pyy) => {
      const qx = Math.abs(pxx - (x + w / 2)) - (w / 2 - rad);
      const qy = Math.abs(pyy - (y + h / 2)) - (h / 2 - rad);
      const ax = Math.max(qx, 0);
      const ay = Math.max(qy, 0);
      return Math.sqrt(ax * ax + ay * ay) + Math.min(Math.max(qx, qy), 0) - rad;
    },
    x - 2, y - 2, x + w + 2, y + h + 2, c, alpha,
  );
}

// capsule from (x1,y1) to (x2,y2) with radius r
function line(x1: number, y1: number, x2: number, y2: number, r: number, c: RGB, alpha = 1) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  paint(
    (x, y) => {
      let t = len2 === 0 ? 0 : ((x - x1) * dx + (y - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const ex = x - (x1 + dx * t);
      const ey = y - (y1 + dy * t);
      return Math.sqrt(ex * ex + ey * ey) - r;
    },
    Math.min(x1, x2) - r - 2, Math.min(y1, y2) - r - 2,
    Math.max(x1, x2) + r + 2, Math.max(y1, y2) + r + 2, c, alpha,
  );
}

function poly(pts: [number, number][], c: RGB, alpha = 1) {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const [x, y] of pts) {
    x0 = Math.min(x0, x); y0 = Math.min(y0, y);
    x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  paint(
    (x, y) => {
      let d = 1e9;
      let inside = false;
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, yi] = pts[i];
        const [xj, yj] = pts[j];
        // distance to segment
        const dx = xj - xi;
        const dy = yj - yi;
        const l2 = dx * dx + dy * dy;
        let t = l2 === 0 ? 0 : ((x - xi) * dx + (y - yi) * dy) / l2;
        t = Math.max(0, Math.min(1, t));
        const ex = x - (xi + dx * t);
        const ey = y - (yi + dy * t);
        d = Math.min(d, Math.sqrt(ex * ex + ey * ey));
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside ? -d : d;
    },
    x0 - 2, y0 - 2, x1 + 2, y1 + 2, c, alpha,
  );
}

// stroked arc of an ellipse, angles in radians (0 = +x, clockwise since y down)
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, thick: number, c: RGB, alpha = 1) {
  const r = Math.max(rx, ry) + thick + 2;
  paint(
    (x, y) => {
      const dx = x - cx;
      const dy = y - cy;
      let ang = Math.atan2(dy / ry, dx / rx);
      // normalise into [a0, a0 + 2pi)
      while (ang < a0) ang += Math.PI * 2;
      while (ang >= a0 + Math.PI * 2) ang -= Math.PI * 2;
      if (ang <= a1) {
        const u = dx / rx;
        const v = dy / ry;
        return Math.abs(Math.sqrt(u * u + v * v) - 1) * Math.min(rx, ry) - thick / 2;
      }
      const ex0 = cx + rx * Math.cos(a0);
      const ey0 = cy + ry * Math.sin(a0);
      const ex1 = cx + rx * Math.cos(a1);
      const ey1 = cy + ry * Math.sin(a1);
      const d0 = Math.hypot(x - ex0, y - ey0);
      const d1 = Math.hypot(x - ex1, y - ey1);
      return Math.min(d0, d1) - thick / 2;
    },
    cx - r, cy - r, cx + r, cy + r, c, alpha,
  );
}

// one wet pawprint: main pad + four toes, rotated
function pawprint(cx: number, cy: number, s: number, rot: number, c: RGB, alpha = 1) {
  const cos = Math.cos(rot);
  const sin = Math.sin(rot);
  const at = (u: number, v: number): [number, number] => [cx + u * cos - v * sin, cy + u * sin + v * cos];
  const [mx, my] = at(0, 6 * s);
  ellipse(mx, my, 17 * s, 14 * s, c, rot, alpha);
  const toes: [number, number][] = [[-25, -9], [-9, -19], [9, -19], [25, -9]];
  for (const [u, v] of toes) {
    const [tx, ty] = at(u * s, v * s);
    ellipse(tx, ty, 6.5 * s, 8.5 * s, c, rot, alpha);
  }
}

// ============================== palette ==============================
const WALL = hex("#f6dfba");
const WALL_D = hex("#eecfa0");
const FLOOR = hex("#b5763f");
const FLOOR_D = hex("#9c6232");
const RUG = hex("#2e7d7b");
const RUG_D = hex("#22635f");
const RUG_RIM = hex("#e8b34b");
const INK = hex("#33302e");
const CAT = hex("#7d8aa0");
const CAT_D = hex("#5d6b82");
const CAT_L = hex("#f4f1ea");
const PINK = hex("#f2a7b8");
const GOLD = hex("#f7c948");
const WATER = hex("#8fd3e8");
const WATER_D = hex("#5fb2d4");
const GLASS = hex("#cfeef7");
const FISH = hex("#ff8a2a");
const FISH_D = hex("#e56b12");
const WET = hex("#0f3532");

// ============================== room ==============================
// wall with a soft vertical gradient + faint stripes
for (let y = 0; y < 660; y++) {
  const t = y / 660;
  const r = 250 - 14 * t;
  const g = 228 - 22 * t;
  const b = 190 - 30 * t;
  for (let x = 0; x < W; x++) {
    const stripe = Math.floor(x / 64) % 2 === 0 ? 0 : -7;
    const i = (y * W + x) * 3;
    px[i] = r + stripe;
    px[i + 1] = g + stripe;
    px[i + 2] = b + stripe;
  }
}
// floor with planks
for (let y = 660; y < H; y++) {
  const t = (y - 660) / (H - 660);
  for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3;
    px[i] = 190 - 34 * t;
    px[i + 1] = 124 - 26 * t;
    px[i + 2] = 70 - 16 * t;
  }
}
for (const y of [712, 782, 862, 952]) line(0, y, W, y, 3, FLOOR_D, 0.55);
for (const [x, y0, y1] of [[180, 660, 712], [560, 660, 712], [900, 660, 712], [340, 712, 782], [740, 712, 782], [120, 782, 862], [520, 782, 862], [880, 782, 862], [300, 862, 952], [700, 862, 952]] as const) {
  line(x, y0, x - 26, y1, 3, FLOOR_D, 0.45);
}
// skirting board
rect(0, 618, W, 44, 0, hex("#fff6e3"));
line(0, 618, W, 618, 3, WALL_D);
line(0, 660, W, 660, 3, hex("#d9b988"));

// window, top-left, with sun and curtains
rect(56, 52, 300, 330, 14, hex("#8a5a33"));
rect(72, 68, 268, 298, 8, hex("#bfe6f5"));
ellipse(150, 140, 44, 44, GOLD);
ellipse(150, 140, 58, 58, GOLD, 0, 0.25);
ellipse(258, 128, 52, 24, hex("#ffffff"));
ellipse(292, 142, 40, 20, hex("#ffffff"));
ellipse(120, 268, 70, 26, hex("#9fd8a8"));
ellipse(268, 282, 84, 30, hex("#86c993"));
line(206, 68, 206, 366, 7, hex("#8a5a33"));
line(72, 217, 340, 217, 7, hex("#8a5a33"));
poly([[56, 52], [128, 52], [104, 382], [56, 382]], hex("#d95f5f"));
poly([[356, 52], [284, 52], [308, 382], [356, 382]], hex("#d95f5f"));
for (const x of [78, 98]) line(x, 60, x - 14, 374, 4, hex("#b94a4a"), 0.7);
for (const x of [314, 334]) line(x, 60, x + 14, 374, 4, hex("#b94a4a"), 0.7);
rect(40, 382, 332, 18, 6, hex("#a06a3c"));
// sunlight spilling across the floor
poly([[120, 400], [340, 400], [560, 800], [210, 830]], hex("#ffe9a8"), 0.20);

// picture frame, top-right: a portrait of a goldfish (foreshadowing)
rect(742, 66, 216, 176, 10, hex("#8a5a33"));
rect(758, 82, 184, 144, 6, hex("#dff3f9"));
ellipse(838, 154, 52, 34, FISH);
poly([[884, 154], [922, 124], [922, 184]], FISH_D);
ellipse(812, 144, 8, 8, INK);
ellipse(774, 116, 7, 7, WATER_D);
ellipse(792, 100, 5, 5, WATER_D);
arc(800, 162, 12, 10, Math.PI * 0.15, Math.PI * 0.85, 5, FISH_D);

// wall clock, right: hands at a suspicious hour
ellipse(918, 352, 62, 62, hex("#fff6e3"));
ring(918, 352, 62, 62, 10, hex("#8a5a33"));
for (let k = 0; k < 12; k++) {
  const a = (k / 12) * Math.PI * 2;
  line(918 + 46 * Math.cos(a), 352 + 46 * Math.sin(a), 918 + 54 * Math.cos(a), 352 + 54 * Math.sin(a), 3, INK);
}
line(918, 352, 918, 312, 6, INK);
line(918, 352, 950, 368, 6, INK);
ellipse(918, 352, 7, 7, hex("#d95f5f"));

// potted plant, far right
for (const [x2, y2, w] of [[930, 470, 17], [884, 500, 15], [976, 496, 15], [906, 442, 14], [958, 446, 14]] as const) {
  line(930, 596, x2, y2, w, hex("#3e8e5a"));
  ellipse(x2, y2, w + 6, w + 16, hex("#4da66a"), (x2 - 930) / 90);
}
poly([[884, 596], [976, 596], [960, 696], [900, 696]], hex("#c96f4a"));
rect(876, 578, 108, 30, 8, hex("#b25a38"));

// books on the floor, far left
rect(52, 640, 128, 30, 6, hex("#d95f5f"));
rect(64, 612, 108, 30, 6, hex("#3e7cb1"));
rect(78, 586, 88, 28, 6, hex("#e8b34b"));
rect(52, 640, 18, 30, 6, hex("#b94a4a"));

// ============================== rug ==============================
ellipse(512, 856, 478, 152, RUG_D);
ellipse(512, 848, 462, 142, RUG);
ring(512, 848, 420, 122, 7, RUG_RIM);
ring(512, 848, 352, 96, 5, RUG_RIM, 0, 0.75);
for (let k = 0; k < 28; k++) {
  const a = (k / 28) * Math.PI * 2;
  ellipse(512 + 386 * Math.cos(a), 848 + 109 * Math.sin(a), 9, 6, RUG_RIM, a, 0.9);
}
// rug fringe
for (let x = 70; x <= 954; x += 28) {
  line(x, 982, x - 6, 1012, 4, hex("#e8dcc0"), 0.9);
}

// ============================== the evidence ==============================
// spreading puddle (union of blobs) in front-left
const puddle: [number, number, number, number][] = [
  [268, 836, 196, 62], [150, 806, 96, 40], [392, 862, 110, 44],
  [240, 884, 150, 40], [96, 848, 62, 30], [452, 828, 62, 28],
];
for (const [cx, cy, rx, ry] of puddle) ellipse(cx, cy, rx, ry, WATER_D, 0, 0.85);
for (const [cx, cy, rx, ry] of puddle) ellipse(cx, cy - 5, rx - 8, ry - 7, WATER, 0, 0.95);
// sparkle highlights on the water
for (const [x, y, s] of [[150, 824, 16], [330, 852, 20], [420, 818, 13], [226, 876, 15], [96, 842, 11]] as const) {
  line(x - s, y, x + s, y, 4, hex("#ffffff"), 0.85);
  line(x, y - s * 0.55, x, y + s * 0.55, 4, hex("#ffffff"), 0.85);
}
// splash droplets
for (const [x, y, r] of [[86, 742, 10], [140, 712, 8], [404, 756, 9], [452, 790, 7], [60, 792, 7], [368, 716, 7]] as const) {
  ellipse(x, y, r * 0.72, r, WATER_D);
  ellipse(x - r * 0.25, y - r * 0.3, r * 0.28, r * 0.36, hex("#ffffff"), 0, 0.9);
}

// overturned goldfish bowl, on its side, mouth facing the puddle
ellipse(238, 742, 118, 30, hex("#000000"), 0, 0.14); // shadow
ellipse(232, 676, 116, 104, GLASS, -0.5, 0.82); // glass body
ellipse(232, 676, 116, 104, WATER, -0.5, 0.35);
ring(232, 676, 116, 104, 7, hex("#9fd4e8"), -0.5, 0.95);
// remaining water sloshed to one side of the bowl
ellipse(196, 724, 66, 34, WATER_D, -0.4, 0.85);
ellipse(196, 716, 58, 27, WATER, -0.4, 0.9);
// the open rim, tilted toward the viewer and the puddle
ellipse(316, 716, 40, 74, hex("#eaf9fd"), -0.55, 0.95);
ring(316, 716, 40, 74, 10, hex("#7fc4de"), -0.55);
ellipse(316, 716, 27, 58, WATER_D, -0.55, 0.55);
// glass highlight + a couple of pebbles that escaped
arc(196, 636, 74, 62, Math.PI * 1.05, Math.PI * 1.55, 13, hex("#ffffff"), 0.75);
for (const [x, y, c] of [[372, 782, "#d95f5f"], [120, 776, "#3e7cb1"], [330, 800, "#e8b34b"], [176, 800, "#7bc47f"]] as const) {
  ellipse(x, y, 13, 9, hex(c));
  ellipse(x - 4, y - 3, 4, 3, hex("#ffffff"), 0, 0.8);
}

// the goldfish: alive, unharmed, and absolutely not buying it
ellipse(252, 838, 66, 20, hex("#000000"), 0, 0.12);
poly([[198, 824], [148, 792], [154, 824], [148, 856]], FISH_D); // tail
ellipse(252, 824, 62, 40, FISH, 0.08); // body, head toward the cat
ellipse(252, 838, 44, 24, hex("#ffb066"), 0.08); // belly
poly([[266, 792], [236, 762], [222, 794]], FISH_D); // dorsal fin
ellipse(242, 846, 20, 12, FISH_D, -0.6); // side fin
arc(282, 824, 20, 30, Math.PI * 0.58, Math.PI * 1.42, 6, FISH_D); // gill
for (const [x, y] of [[246, 812], [222, 826], [252, 832]] as const) {
  arc(x, y, 12, 12, Math.PI * 0.6, Math.PI * 1.4, 4, FISH_D, 0.8); // scales
}
// accusatory eye, pupil locked on the cat (to the right)
ellipse(292, 812, 17, 17, hex("#ffffff"));
ellipse(299, 812, 8.5, 8.5, INK);
ellipse(302, 808, 3, 3, hex("#ffffff"));
line(312, 788, 276, 798, 7, FISH_D); // lowered, accusing eyebrow
ring(306, 840, 10, 12, 6, FISH_D); // O-shaped mouth
ellipse(276, 836, 11, 7, PINK, 0, 0.65); // cheek
// indignant bubbles drifting toward the suspect
ring(340, 782, 11, 11, 4, WATER_D, 0, 0.9);
ring(364, 748, 8, 8, 4, WATER_D, 0, 0.9);

// wet pawprint trail: from the puddle, step by step, to the cat's own paws
const trail: [number, number, number, number][] = [
  [352, 918, 1.25, 1.45], [430, 952, 1.3, 1.65], [508, 922, 1.3, 1.45],
  [578, 954, 1.3, 1.65],
];
for (const [x, y, s, rot] of trail) pawprint(x, y, s, rot, WET, 0.92);
for (const [x, y, s, rot] of trail) pawprint(x - 3, y - 4, s * 0.55, rot, WATER, 0.5);

// ============================== the suspect ==============================
// One big prim cat, dead centre-right, sitting bolt upright, paws together,
// eyes serenely shut, chin high. Butter would not melt.
const CX = 672;
ellipse(CX, 918, 252, 42, hex("#000000"), 0, 0.16); // shadow

// tail curled neatly around the front, tip still dripping wet
arc(CX, 806, 238, 118, Math.PI * 0.02, Math.PI * 0.98, 46, CAT);
arc(CX, 806, 238, 118, Math.PI * 0.02, Math.PI * 0.98, 46, CAT_D, 0.0);
for (const a of [0.18, 0.38, 0.58, 0.78]) {
  const x = CX + 238 * Math.cos(Math.PI * a);
  const y = 806 + 118 * Math.sin(Math.PI * a);
  line(x - 6, y - 20, x + 6, y + 20, 9, CAT_D, 0.85);
}
ellipse(CX - 232, 824, 30, 24, CAT_L, 0.5); // pale tail tip, by the last pawprint
ellipse(CX - 246, 862, 8, 12, WATER_D); // drip off the tail tip

// haunches
ellipse(CX - 168, 782, 104, 128, CAT, 0.25);
ellipse(CX + 168, 782, 104, 128, CAT, -0.25);
ellipse(CX - 196, 884, 84, 34, CAT, 0.1);
ellipse(CX + 196, 884, 84, 34, CAT, -0.1);
for (const sx of [-1, 1]) {
  for (const dy of [-46, -6, 34]) {
    arc(CX + sx * 196, 782 + dy, 34, 16, sx > 0 ? -0.5 : Math.PI - 0.9, sx > 0 ? 0.9 : Math.PI + 0.5, 10, CAT_D, 0.8);
  }
  // hind toes
  for (const t of [-34, 0, 34]) line(CX + sx * 196 + t, 892, CX + sx * 196 + t, 910, 5, CAT_D, 0.8);
}

// body: a tall, composed teardrop
ellipse(CX, 676, 196, 248, CAT);
ellipse(CX, 712, 128, 196, CAT_L); // white chest and belly
// chest fluff scallops
for (const [dx, dy] of [[-52, 566], [0, 552], [52, 566], [-34, 606], [34, 606]] as const) {
  arc(CX + dx, dy, 30, 22, Math.PI * 0.08, Math.PI * 0.92, 7, hex("#ddd6c8"));
}
// side stripes
for (const sx of [-1, 1]) {
  for (const dy of [-120, -64, -8, 48]) {
    line(CX + sx * 168, 676 + dy, CX + sx * 128, 690 + dy, 11, CAT_D, 0.85);
  }
}

// front legs, perfectly parallel, paws neatly together — and wet
for (const sx of [-1, 1]) {
  rect(CX + sx * 56 - 34, 668, 68, 218, 32, CAT);
  rect(CX + sx * 56 - 34, 668, 68, 218, 32, CAT_L, 0.35);
  ellipse(CX + sx * 56, 892, 46, 30, CAT_L);
  for (const t of [-18, 0, 18]) line(CX + sx * 56 + t, 884, CX + sx * 56 + t, 904, 5, CAT_D, 0.75);
  // damp sheen on the guilty paws
  ellipse(CX + sx * 56 - 12, 882, 18, 9, WATER, -0.3, 0.75);
}
line(CX, 690, CX, 872, 6, CAT_D, 0.55); // seam between the prim legs
ellipse(CX - 84, 936, 9, 13, WATER_D); // drip under the left paw
ellipse(CX + 78, 942, 7, 10, WATER_D);

// ears, upright and alert (too alert)
poly([[CX - 176, 330], [CX - 150, 128], [CX - 34, 238]], CAT);
poly([[CX + 176, 330], [CX + 150, 128], [CX + 34, 238]], CAT);
poly([[CX - 148, 300], [CX - 136, 176], [CX - 66, 244]], PINK);
poly([[CX + 148, 300], [CX + 136, 176], [CX + 66, 244]], PINK);
line(CX - 150, 128, CX - 176, 330, 8, CAT_D, 0.6);
line(CX + 150, 128, CX + 176, 330, 8, CAT_D, 0.6);

// head: large, round, chin up
ellipse(CX, 368, 204, 178, CAT);
// forehead tabby stripes
for (const dx of [-72, -36, 0, 36, 72]) {
  line(CX + dx, 206, CX + dx * 0.86, 262, 13, CAT_D, 0.9);
}
// cheek stripes
for (const sx of [-1, 1]) {
  line(CX + sx * 188, 392, CX + sx * 138, 404, 11, CAT_D, 0.85);
  line(CX + sx * 182, 440, CX + sx * 136, 442, 11, CAT_D, 0.85);
}
// pale muzzle
ellipse(CX, 462, 104, 72, CAT_L);
ellipse(CX - 62, 446, 56, 44, CAT_L);
ellipse(CX + 62, 446, 56, 44, CAT_L);

// serenely closed eyes: two calm downward curves, lashes of pure innocence
arc(CX - 88, 368, 46, 34, Math.PI * 0.12, Math.PI * 0.88, 13, INK);
arc(CX + 88, 368, 46, 34, Math.PI * 0.12, Math.PI * 0.88, 13, INK);
for (const sx of [-1, 1]) {
  line(CX + sx * 132, 384, CX + sx * 150, 398, 8, INK); // outer lash
  // raised, blameless brows
  arc(CX + sx * 88, 330, 44, 26, Math.PI * 1.18, Math.PI * 1.82, 9, CAT_D);
}
// nose and the tiniest smug mouth
poly([[CX - 22, 438], [CX + 22, 438], [CX, 462]], hex("#e56b8a"));
line(CX, 462, CX, 478, 6, INK);
arc(CX - 22, 472, 22, 16, Math.PI * 0.1, Math.PI * 0.95, 7, INK);
arc(CX + 22, 472, 22, 16, Math.PI * 0.05, Math.PI * 0.9, 7, INK);
// blush
ellipse(CX - 138, 452, 34, 18, PINK, 0, 0.55);
ellipse(CX + 138, 452, 34, 18, PINK, 0, 0.55);
// whiskers, fanned with dignity — one still carries a droplet
for (const sx of [-1, 1]) {
  line(CX + sx * 66, 448, CX + sx * 216, 424, 5, hex("#ffffff"), 0.95);
  line(CX + sx * 70, 466, CX + sx * 222, 466, 5, hex("#ffffff"), 0.95);
  line(CX + sx * 66, 484, CX + sx * 210, 508, 5, hex("#ffffff"), 0.95);
}
ellipse(CX - 216, 424, 8, 12, WATER_D);
ellipse(CX - 219, 420, 3, 4, hex("#ffffff"), 0, 0.9);

// the halo: slightly tilted, doing a lot of heavy lifting
ring(CX + 6, 118, 104, 30, 17, GOLD, -0.07, 0.35);
ring(CX + 6, 118, 104, 30, 11, GOLD, -0.07);
ring(CX + 6, 114, 104, 30, 4, hex("#ffe9a8"), -0.07);
for (const [x, y, s] of [[CX - 150, 96, 15], [CX + 164, 140, 12], [CX + 128, 66, 10]] as const) {
  line(x - s, y, x + s, y, 5, GOLD, 0.9);
  line(x, y - s, x, y + s, 5, GOLD, 0.9);
}

// one last wet print, right beside the prim paws, sealing the case
pawprint(CX - 128, 922, 1.0, 1.25, WET, 0.92);
// redraw the trail in the foreground so no print hides behind the suspect:
// puddle -> rug -> paws, readable even at thumbnail size
for (const [x, y, s, rot] of trail) pawprint(x, y, s, rot, WET, 0.95);
for (const [x, y, s, rot] of trail) pawprint(x - 3, y - 4, s * 0.5, rot, WATER, 0.45);

// ============================== PNG out ==============================
const CRC_TABLE = new Int32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_TABLE[n] = c;
}
function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const raw = Buffer.alloc(H * (1 + W * 3));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 3)] = 0; // filter: none
  Buffer.from(px.buffer, y * W * 3, W * 3).copy(raw, y * (1 + W * 3) + 1);
}
const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 2; // colour type: truecolour RGB
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

const out = process.env.OUTPUT_PATH || "/output/entry.png";
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, png, { mode: 0o644 });
chmodSync(out, 0o644);
console.log(`wrote ${out} (${W}x${H}, ${png.length} bytes)`);
