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

// ---- Legs ---------------------------------------------------------------------
// Like a real walk: each foot is planted 36 of 60 frames and swings 24, the legs
// half a cycle apart (both feet down at frames 24-30 and 54-60). Every joint
// follows a smooth curve, so no limb ever changes direction instantly.
// Phase = frames since that foot landed: front lands at 54, back at 24.
const LANDED = { "leg-front": 54, "leg-back": 24 } as const;

/**
 * Thigh angle (Rive rotation: -25 = forward, +25 = back) by phase. Pushes back at
 * a steady pace through mid-stance, slows to a stop just before toe-off, swings
 * forward on an eased curve and slows again just before landing (velocity is
 * continuous everywhere).
 */
function thighAngle(phase: number): number {
  const RISE = 36; // forward-most (phase -3) -> back-most (phase 33)
  const t = (((phase + 3) % 60) + 60) % 60;
  if (t < RISE) {
    const u = t / RISE;
    const r = 0.25; // fraction of the push spent speeding up / slowing down
    const s = u < r ? (u * u) / (2 * r * (1 - r)) : u < 1 - r ? (u - r / 2) / (1 - r) : 1 - ((1 - u) * (1 - u)) / (2 * r * (1 - r));
    return -25 + 50 * s;
  }
  const u = (t - RISE) / (60 - RISE);
  return 25 - 50 * ((1 - Math.cos(Math.PI * u)) / 2);
}

/** Knee bend (degrees, negative = bent back) by phase, as smooth control points. */
const KNEE: [number, number][] = [
  [0, -5], //   heel strike, leg nearly straight
  [6, -14], //  takes the weight
  [18, -6], //  mid-stance
  [28, -16], // heel starts to lift
  [36, -40], // toe-off
  [43, -62], // swing: most bent, foot clear of the road
  [50, -45],
  [54, -20],
  [57, -8], //  straightening before the heel lands
];

/** Periodic Catmull-Rom through (phase, value) points: smooth, passes through each point. */
function smoothCycle(points: [number, number][], phase: number, period = 60): number {
  const p = ((phase % period) + period) % period;
  const n = points.length;
  let i = n - 1;
  for (let j = 0; j < n; j++) if (points[j][0] <= p) i = j;
  const at = (j: number): [number, number] => {
    const [x, y] = points[((j % n) + n) % n];
    return [x + Math.floor(j / n) * period, y];
  };
  const [x0, y0] = at(i - 1), [x1, y1] = at(i), [x2, y2] = at(i + 1), [x3, y3] = at(i + 2);
  const t = (p - x1) / (x2 - x1);
  // Tangents for uneven spacing (Catmull-Rom on a non-uniform grid).
  const m1 = ((y2 - y0) / (x2 - x0)) * (x2 - x1);
  const m2 = ((y3 - y1) / (x3 - x1)) * (x2 - x1);
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * y1 + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * y2 + (t3 - t2) * m2;
}

/** A rotation key: value is the Rive rotation in degrees (forward swing = negative). */
const k = (frame: number, value: number, ease: DocEase): DocKey => ({ frame, value: Math.round(value * 100) / 100, ease });

/** Forward angles in degrees -> rotation keys (forward = toward +x = counter-clockwise). */
const fwd = (keys: [number, number][], ease: DocEase = swing): DocKey[] => keys.map(([frame, deg]) => ({ frame, value: -deg, ease }));

const tracks = [
  // Legs: generated below (smooth per-frame curves).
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
  ],
});

// ---- The road follows the planted foot -------------------------------------
// Forward kinematics: at every frame, find the planted foot in artboard space
// and move the road by exactly as much as that foot moves back, so the planted
// foot never slides. The planted leg is the one whose thigh swings backward.
const walk = doc.animations[0];
for (const [leg, landed] of Object.entries(LANDED)) {
  const thighKeys: DocKey[] = [];
  const kneeKeys: DocKey[] = [];
  for (let f = 0; f <= walk.duration; f++) {
    const phase = (f - landed + 60) % 60;
    thighKeys.push(k(f, thighAngle(phase), "linear"));
    kneeKeys.push(k(f, -smoothCycle(KNEE, phase), "linear")); // knee bends back = positive rotation
  }
  walk.tracks.push({ object: `${leg}-upper`, prop: "rotation", keys: thighKeys }, { object: `${leg}-lower`, prop: "rotation", keys: kneeKeys });
}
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
// The foot touches the road with its heel (0, 55) or, as it rolls, its toe (14, 55) in the lower leg.
const point = (leg: string, frame: number, px: number) => {
  const m = world(`${leg}-lower`, frame);
  return { x: m[0] * px + m[2] * 55 + m[4], y: m[1] * px + m[3] * 55 + m[5] };
};
const contact = (leg: string, frame: number) => (point(leg, frame, 14).y > point(leg, frame, 0).y ? 14 : 0);
const foot = (leg: string, frame: number, px = contact(leg, frame)) => point(leg, frame, px);
const thigh = (leg: string, frame: number) => valueOf(doc.objects.find((o) => o.id === `${leg}-upper`)!, "rotation", poseAt(walk, frame));
// A planted thigh rotates back (rotation grows). When both are planted, use the lower foot.
// The cycle wraps: frame 0 follows frame 59.
const plantedLeg = (leg: string, frame: number) => thigh(leg, frame === 0 ? walk.duration : frame) > thigh(leg, (frame === 0 ? walk.duration : frame) - 1) + 1e-6;
const planted = (frame: number) => {
  const front = plantedLeg("leg-front", frame);
  const back = plantedLeg("leg-back", frame);
  if (front && back) return foot("leg-front", frame).y >= foot("leg-back", frame).y ? "leg-front" : "leg-back";
  return front ? "leg-front" : "leg-back";
};
// The body rides on the planted leg: at every frame its height puts the planted
// foot exactly on the road (no floating, no sinking). The walk's up-and-down
// motion comes from the leg geometry, as in a real walk.
const ROAD_TOP = 340;
const lowest = (leg: string, f: number) => Math.max(point(leg, f, 0).y, point(leg, f, 14).y);
const bodyKeys: DocKey[] = [];
for (let f = 0; f <= walk.duration; f++) {
  // Poses are evaluated with the body at its base height (no body track yet).
  bodyKeys.push({ frame: f, value: Math.round((doc.objects.find((o) => o.id === "body")!.y + ROAD_TOP - lowest(planted(f), f)) * 100) / 100, ease: "linear" });
}
walk.tracks.push({ object: "body", prop: "y", keys: bodyKeys });

const roadKeys: DocKey[] = [{ frame: 0, value: 0, ease: "linear" }];
let travelled = 0;
for (let f = 1; f <= walk.duration; f++) {
  const leg = planted(f);
  const px = contact(leg, f); // the same point of the foot at both frames
  travelled += foot(leg, f - 1, px).x - foot(leg, f, px).x; // the planted foot moves back; the road moves with it
  roadKeys.push({ frame: f, value: Math.round(travelled * 100) / 100, ease: "linear" });
}
// Smooth the road's speed over a few frames (centered, wrapping around the loop,
// same total): the handover between feet otherwise makes it stall for a frame.
// The planted foot drifts by at most a fraction of a pixel (reported below).
{
  const raw = roadKeys.map((k) => k.value);
  const speed = raw.slice(1).map((v, i) => v - raw[i]);
  const n = speed.length;
  const W = 2; // frames on each side
  const smooth = speed.map((_, i) => {
    let sum = 0;
    for (let d = -W; d <= W; d++) sum += speed[(i + d + n) % n];
    return sum / (2 * W + 1);
  });
  let acc = 0;
  let drift = 0;
  for (let i = 0; i < n; i++) {
    acc += smooth[i];
    drift = Math.max(drift, Math.abs(acc - (raw[i + 1] - raw[0])));
    roadKeys[i + 1].value = Math.round(acc * 100) / 100;
  }
  travelled = acc;
  console.log(`road: smoothed, planted foot drift at most ${drift.toFixed(2)} px`);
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
