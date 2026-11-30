/**
 * Stick man walking on a road: tests drawing (ellipse, lines, rectangles,
 * nested groups), animation (rotation and position keys with cubic easing),
 * and an unsigned scripted effect (the road's center dashes, a Luau path
 * effect whose offset is animated so the road seems to move).
 *
 * Builds a project document, the same JSON the editor saves, then converts it:
 *   node examples/stickman.ts  ->  examples/stickman.json + out/stickman.riv
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { docToRiv, emptyDoc, poseAt, valueOf, type DocEase, type DocKey, type DocObject, type DocStroke } from "../src/index.ts";

const doc = emptyDoc();
doc.artboard.name = "Stickman";

const INK = 0xff2b2b2b;
const BACK = 0xff9a9a9a; // limbs on the far side
const stroke = (color: number): DocStroke => ({ color, thickness: 7, cap: "round", join: "round" });

function obj(o: Partial<DocObject> & Pick<DocObject, "id" | "kind">): DocObject {
  const full: DocObject = { parent: null, name: o.id, x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: null, stroke: null, ...o };
  doc.objects.push(full);
  return full;
}

// The road: surface, edge line, and scripted center dashes. The dashes need a
// runtime that accepts unsigned scripts; official runtimes skip that stroke.
obj({ id: "road", kind: "group", y: 372 });
obj({ id: "road-surface", kind: "rect", parent: "road", x: 200, width: 440, height: 64, fill: { color: 0xff55585e } });
obj({ id: "road-edge", kind: "polyline", parent: "road", points: [[-20, -32], [420, -32]], stroke: { ...stroke(0xff8a8d93), thickness: 3, cap: "butt" } });
obj({
  id: "road-dashes",
  kind: "polyline",
  parent: "road",
  points: [[-20, 2], [420, 2]],
  stroke: { color: 0xfff2efe6, thickness: 5, cap: "butt", join: "miter", effect: { kind: "dash", dashLength: 26, gapLength: 22, offset: 0 } },
});
// The body bobs; everything hangs off it. The figure faces right (+x).
obj({ id: "body", kind: "group", x: 200, y: 190 });

/** Upper + lower limb. Segments point down (+y) at rotation 0. */
function limb(name: string, y: number, upper: number, lower: number, color: number, foot = false) {
  obj({ id: `${name}-upper`, kind: "group", parent: "body", y });
  obj({ id: `${name}-upper-line`, kind: "polyline", parent: `${name}-upper`, points: [[0, 0], [0, upper]], stroke: stroke(color) });
  obj({ id: `${name}-lower`, kind: "group", parent: `${name}-upper`, y: upper });
  obj({
    id: `${name}-lower-line`,
    kind: "polyline",
    parent: `${name}-lower`,
    points: foot ? [[0, 0], [0, lower], [14, lower]] : [[0, 0], [0, lower]],
    stroke: stroke(color),
  });
}

// Far side first: objects created later draw on top.
limb("leg-back", 45, 58, 55, BACK, true);
limb("arm-back", -45, 42, 38, BACK);
obj({ id: "torso", kind: "polyline", parent: "body", points: [[0, -55], [0, 45]], stroke: stroke(INK) });
obj({ id: "head", kind: "ellipse", parent: "body", y: -82, width: 40, height: 44, stroke: stroke(INK) });
limb("leg-front", 45, 58, 55, INK, true);
limb("arm-front", -45, 42, 38, INK);

const swing: DocEase = [0.45, 0, 0.55, 1];
const snap: DocEase = [0.3, 0, 0.2, 1];

/** A rotation key: value is the Rive rotation in degrees (forward swing = negative). */
const k = (frame: number, value: number, ease: DocEase): DocKey => ({ frame, value: Math.round(value * 100) / 100, ease });

/** Forward angles in degrees -> rotation keys (forward = toward +x = counter-clockwise). */
const fwd = (keys: [number, number][], ease: DocEase = swing): DocKey[] => keys.map(([frame, deg]) => ({ frame, value: -deg, ease }));

const tracks = [
  // Legs, like a real walk: each foot is planted 36 frames and swings 24, the
  // legs half a cycle apart, so both feet are down briefly (frames 24-30 and
  // 54-60). A planted thigh rotates back at a constant rate (steady pace); the
  // swing is eased, with the knee bent so the foot clears the road until it
  // lands at its forward-most point. Thigh angle: -25 forward .. +25 back.
  // front: planted 54 -> 90 (= 30), swinging 30 -> 54
  { object: "leg-front-upper", keys: [k(0, -50 / 3, "linear"), k(30, 25, swing), k(54, -25, "linear"), k(60, -50 / 3, "linear")] },
  { object: "leg-front-lower", keys: fwd([[0, -5], [15, -10], [30, -18], [36, -60], [44, -55], [50, -32], [54, -6], [60, -5]], snap) },
  // back: planted 24 -> 60, swinging 0 -> 24
  { object: "leg-back-upper", keys: [k(0, 25, swing), k(24, -25, "linear"), k(60, 25, "linear")] },
  { object: "leg-back-lower", keys: fwd([[0, -16], [6, -60], [14, -55], [20, -32], [24, -6], [45, -10], [60, -16]], snap) },
  // Arms swing opposite to the legs, elbows slightly bent forward.
  { object: "arm-front-upper", keys: fwd([[0, -22], [30, 22], [60, -22]]) },
  { object: "arm-front-lower", keys: fwd([[0, 10], [30, 40], [60, 10]]) },
  { object: "arm-back-upper", keys: fwd([[0, 22], [30, -22], [60, 22]]) },
  { object: "arm-back-lower", keys: fwd([[0, 40], [30, 10], [60, 40]]) },
].map((t) => ({ ...t, prop: "rotation" as const }));

doc.animations.push({
  id: "walk",
  name: "walk",
  fps: 60,
  duration: 60,
  loop: "loop",
  tracks: [
    ...tracks,
    // The body is lowest while both feet are down (frames 27, 57), highest mid-stance (12, 42).
    { object: "body", prop: "y", keys: [k(0, 189, swing), k(12, 182, swing), k(27, 190, swing), k(42, 182, swing), k(57, 190, swing), k(60, 189, swing)] },
  ],
});

// ---- The road follows the planted foot -------------------------------------
// Forward kinematics: at every frame, find the planted foot in artboard space
// and move the road by exactly as much as that foot moves back, so the planted
// foot never slides. The planted leg is the one whose thigh swings backward.
const walk = doc.animations[0];
type M = [number, number, number, number, number, number]; // a b c d e f
const mul = (m: M, n: M): M => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
function world(id: string, frame: number): M {
  const pose = poseAt(walk, frame);
  let m: M = [1, 0, 0, 1, 0, 0];
  const chain: DocObject[] = [];
  for (let o = doc.objects.find((x) => x.id === id); o; o = doc.objects.find((x) => x.id === o!.parent)) chain.unshift(o);
  for (const o of chain) {
    const r = (valueOf(o, "rotation", pose) * Math.PI) / 180;
    const [c, sn] = [Math.cos(r), Math.sin(r)];
    const [sx, sy] = [valueOf(o, "scaleX", pose), valueOf(o, "scaleY", pose)];
    m = mul(m, [c * sx, sn * sx, -sn * sy, c * sy, valueOf(o, "x", pose), valueOf(o, "y", pose)]);
  }
  return m;
}
const foot = (leg: string, frame: number) => {
  const m = world(`${leg}-lower`, frame);
  return { x: m[2] * 55 + m[4], y: m[3] * 55 + m[5] }; // the heel: (0, 55) in the lower leg
};
const thigh = (leg: string, frame: number) => valueOf(doc.objects.find((o) => o.id === `${leg}-upper`)!, "rotation", poseAt(walk, frame));
// A planted thigh rotates back (rotation grows). When both are planted, use the lower foot.
const plantedLeg = (leg: string, frame: number) => thigh(leg, frame) > thigh(leg, frame - 1) + 1e-6;
const planted = (frame: number) => {
  const front = plantedLeg("leg-front", frame);
  const back = plantedLeg("leg-back", frame);
  if (front && back) return foot("leg-front", frame).y >= foot("leg-back", frame).y ? "leg-front" : "leg-back";
  return front ? "leg-front" : "leg-back";
};
const roadKeys: DocKey[] = [{ frame: 0, value: 0, ease: "linear" }];
let travelled = 0;
for (let f = 1; f <= walk.duration; f++) {
  const leg = planted(f);
  travelled += foot(leg, f - 1).x - foot(leg, f).x; // the planted foot moves back; the road moves with it
  roadKeys.push({ frame: f, value: Math.round(travelled * 100) / 100, ease: "linear" });
}
// A whole number of dash periods per loop, so the road loops seamlessly.
const periods = Math.max(1, Math.round(travelled / 48));
const period = travelled / periods;
const dashes = doc.objects.find((o) => o.id === "road-dashes")!;
dashes.stroke!.effect = { kind: "dash", dashLength: Math.round(period * 0.55 * 100) / 100, gapLength: Math.round(period * 0.45 * 100) / 100, offset: 0 };
roadKeys[roadKeys.length - 1].value = Math.round(periods * period * 100) / 100;
walk.tracks.push({ object: "road-dashes", prop: "dashOffset", keys: roadKeys });
console.log(`road: ${travelled.toFixed(1)} px per loop, ${periods} dash periods of ${period.toFixed(1)} px`);

doc.machines.push({
  id: "main",
  name: "main",
  layers: [{ name: "main", states: [{ id: "walking", animation: "walk" }], transitions: [{ from: "entry", to: "walking", duration: 0 }] }],
});

writeFileSync(new URL("./stickman.json", import.meta.url), JSON.stringify(doc, null, 1) + "\n");
mkdirSync(new URL("../out/", import.meta.url), { recursive: true });
const bytes = docToRiv(doc).encode();
writeFileSync(new URL("../out/stickman.riv", import.meta.url), bytes);
console.log(`examples/stickman.json, out/stickman.riv: ${bytes.length} bytes`);
