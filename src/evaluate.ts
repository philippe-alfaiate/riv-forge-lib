/** Evaluate animated values at a frame, matching Rive's keyframe interpolation. */
import type { Doc, DocAnimation, DocEase, DocKey, DocObject, DocProp } from "./doc.ts";

/** cubic-bezier(x1, y1, x2, y2) evaluated at progress x in [0, 1]. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bx = (t: number) => ((1 - 3 * x2 + 3 * x1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
  const by = (t: number) => ((1 - 3 * y2 + 3 * y1) * t + (3 * y2 - 6 * y1)) * t * t + 3 * y1 * t;
  const dx = (t: number) => 3 * (1 - 3 * x2 + 3 * x1) * t * t + 2 * (3 * x2 - 6 * x1) * t + 3 * x1;
  // Newton, then bisection if it does not converge.
  let t = x;
  for (let i = 0; i < 8; i++) {
    const err = bx(t) - x;
    if (Math.abs(err) < 1e-6) return by(t);
    const d = dx(t);
    if (Math.abs(d) < 1e-6) break;
    t -= err / d;
  }
  let lo = 0;
  let hi = 1;
  t = x;
  for (let i = 0; i < 40; i++) {
    const v = bx(t);
    if (Math.abs(v - x) < 1e-6) break;
    if (v < x) lo = t;
    else hi = t;
    t = (lo + hi) / 2;
  }
  return by(t);
}

export function easeAt(e: DocEase, p: number): number {
  if (e === "hold") return 0;
  if (e === "linear") return p;
  return cubicBezier(e[0], e[1], e[2], e[3], p);
}

/** Value of a key track at a (fractional) frame. Keys must be sorted by frame. */
export function trackValue(keys: DocKey[], frame: number): number {
  if (frame <= keys[0].frame) return keys[0].value;
  const last = keys[keys.length - 1];
  if (frame >= last.frame) return last.value;
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (frame >= a.frame && frame < b.frame) {
      const p = (frame - a.frame) / (b.frame - a.frame);
      return a.value + (b.value - a.value) * easeAt(a.ease, p);
    }
  }
  return last.value;
}

export type Pose = Map<string, Partial<Record<DocProp, number>>>;

/** Animated values of every keyed object at a frame (unkeyed properties are absent). */
export function poseAt(anim: DocAnimation | undefined, frame: number): Pose {
  const pose: Pose = new Map();
  if (!anim) return pose;
  for (const t of anim.tracks) {
    if (!t.keys.length) continue;
    let p = pose.get(t.object);
    if (!p) pose.set(t.object, (p = {}));
    p[t.prop] = trackValue(t.keys, frame);
  }
  return pose;
}

/** An object's value for a property: animated if keyed, else its base value. */
export function valueOf(o: DocObject, prop: DocProp, pose: Pose): number {
  const v = pose.get(o.id)?.[prop];
  if (v !== undefined) return v;
  switch (prop) {
    case "x":
    case "y":
    case "rotation":
    case "scaleX":
    case "scaleY":
    case "opacity":
      return o[prop];
    case "width":
      return o.width ?? 0;
    case "height":
      return o.height ?? 0;
    case "thickness":
      return o.stroke?.thickness ?? 0;
    case "dashLength":
      return o.stroke?.effect?.dashLength ?? 0;
    case "dashGap":
      return o.stroke?.effect?.gapLength ?? 0;
    case "dashOffset":
      return o.stroke?.effect?.offset ?? 0;
    default:
      return 0;
  }
}

export function findAnimation(doc: Doc, id: string | null): DocAnimation | undefined {
  return doc.animations.find((a) => a.id === id);
}
