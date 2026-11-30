/**
 * The riv-forge project document: plain JSON an editor saves and opens, and
 * that converts to a .riv file through the builder.
 */
import { RivFile, type Ref, type ScriptAsset, type ScriptEffect } from "./builder.ts";
import { addEffectScript } from "./effects.ts";
import type { AnimatableName } from "./schema.ts";

export const DOC_VERSION = 1;

export type ObjKind = "group" | "ellipse" | "rect" | "polyline";
export type Cap = "butt" | "round" | "square";
export type Join = "miter" | "round" | "bevel";

export interface DocStroke {
  color: number;
  thickness: number;
  cap: Cap;
  join: Join;
  /** Scripted dashes (an unsigned Luau script, see effects.ts). */
  effect?: DocDashEffect;
}

export interface DocDashEffect {
  kind: "dash";
  dashLength: number;
  gapLength: number;
  offset: number;
}

/** Document-level properties of the dash effect, animatable like the others. */
export type DashProp = "dashLength" | "dashGap" | "dashOffset";
export type DocProp = AnimatableName | DashProp;

/** Doc property -> the dash script's input name. */
export const dashInputs: Record<DashProp, keyof Omit<DocDashEffect, "kind">> = {
  dashLength: "dashLength",
  dashGap: "gapLength",
  dashOffset: "offset",
};

export function isDashProp(p: DocProp): p is DashProp {
  return p in dashInputs;
}

export interface DocObject {
  id: string;
  /** null = the artboard */
  parent: string | null;
  kind: ObjKind;
  name: string;
  x: number;
  y: number;
  /** degrees, clockwise */
  rotation: number;
  scaleX: number;
  scaleY: number;
  opacity: number;
  /** ellipse / rect size */
  width?: number;
  height?: number;
  /** rect corner radius */
  radius?: number;
  /** polyline points in the object's space */
  points?: [number, number][];
  closed?: boolean;
  fill: { color: number } | null;
  stroke: DocStroke | null;
}

/** "linear", "hold", or cubic-bezier control points [x1, y1, x2, y2]. */
export type DocEase = "linear" | "hold" | [number, number, number, number];

export interface DocKey {
  frame: number;
  value: number;
  ease: DocEase;
}

export interface DocTrack {
  object: string;
  prop: DocProp;
  keys: DocKey[];
}

export interface DocAnimation {
  id: string;
  name: string;
  fps: number;
  duration: number;
  loop: "oneShot" | "loop" | "pingPong";
  tracks: DocTrack[];
}

export interface DocState {
  id: string;
  animation: string;
}

export interface DocTransition {
  /** a state id, or "entry" / "any" */
  from: string;
  to: string;
  /** milliseconds */
  duration: number;
}

export interface DocLayer {
  name: string;
  states: DocState[];
  transitions: DocTransition[];
}

export interface DocMachine {
  id: string;
  name: string;
  layers: DocLayer[];
}

export interface Doc {
  version: number;
  artboard: { name: string; width: number; height: number; background: number | null };
  /** Sibling order = draw order: later objects draw on top. */
  objects: DocObject[];
  animations: DocAnimation[];
  machines: DocMachine[];
}

/** Properties an object kind can animate. */
export function animatableProps(kind: ObjKind): AnimatableName[] {
  const base: AnimatableName[] = ["x", "y", "rotation", "scaleX", "scaleY", "opacity"];
  if (kind === "ellipse" || kind === "rect") base.push("width", "height");
  return base;
}

/** Properties one object can animate (its kind's, plus its stroke effect's). */
export function objectProps(o: DocObject): DocProp[] {
  const props: DocProp[] = animatableProps(o.kind);
  if (o.stroke?.effect?.kind === "dash") props.push("dashLength", "dashGap", "dashOffset");
  return props;
}

export function emptyDoc(): Doc {
  return {
    version: DOC_VERSION,
    artboard: { name: "Artboard", width: 400, height: 400, background: 0xfff4f1ea },
    objects: [],
    animations: [],
    machines: [],
  };
}

export function children(doc: Doc, parent: string | null): DocObject[] {
  return doc.objects.filter((o) => o.parent === parent);
}

/** Basic structural checks; returns a list of problems (empty = fine). */
export function checkDoc(doc: Doc): string[] {
  const errs: string[] = [];
  const ids = new Set(doc.objects.map((o) => o.id));
  for (const o of doc.objects) {
    if (o.parent !== null && !ids.has(o.parent)) errs.push(`${o.name}: parent ${o.parent} missing`);
    const p = o.parent && doc.objects.find((x) => x.id === o.parent);
    if (p && p.kind !== "group") errs.push(`${o.name}: only groups can have children`);
    if (o.kind === "polyline" && (!o.points || o.points.length < 2)) errs.push(`${o.name}: a line needs 2 points`);
  }
  const anims = new Set(doc.animations.map((a) => a.id));
  for (const a of doc.animations) {
    for (const t of a.tracks) {
      if (!ids.has(t.object)) errs.push(`${a.name}: track for missing object ${t.object}`);
      const target = doc.objects.find((o) => o.id === t.object);
      if (target && isDashProp(t.prop) && !target.stroke?.effect) errs.push(`${a.name}: ${target.name} has no dash effect to animate`);
      for (const k of t.keys) {
        if (!Number.isInteger(k.frame)) errs.push(`${a.name}: key at frame ${k.frame} is not a whole frame`);
        else if (k.frame < 0 || k.frame > a.duration) errs.push(`${a.name}: key at frame ${k.frame} outside 0..${a.duration}`);
      }
    }
  }
  const names = new Set(doc.animations.map((a) => a.name));
  for (const m of doc.machines) {
    if (names.has(m.name)) errs.push(`state machine "${m.name}" has the same name as an animation`);
    for (const l of m.layers) {
      const sids = new Set(l.states.map((s) => s.id));
      for (const s of l.states) if (!anims.has(s.animation)) errs.push(`${m.name}: state plays a missing animation`);
      for (const t of l.transitions) {
        if (t.from !== "entry" && t.from !== "any" && !sids.has(t.from)) errs.push(`${m.name}: transition from a missing state`);
        if (!sids.has(t.to)) errs.push(`${m.name}: transition to a missing state`);
      }
    }
  }
  return errs;
}

/** Convert a project document to a RivFile ready to encode. */
export function docToRiv(doc: Doc): RivFile {
  const errs = checkDoc(doc);
  if (errs.length) throw new Error("document has problems:\n" + errs.join("\n"));

  const file = new RivFile();
  const ab = file.artboard({
    name: doc.artboard.name,
    width: doc.artboard.width,
    height: doc.artboard.height,
    background: doc.artboard.background ?? undefined,
  });

  const refs = new Map<string, Ref>();
  const fxByObject = new Map<string, ScriptEffect>();
  let dashScript: ScriptAsset | undefined;
  const add = (parentId: string | null) => {
    const parent = parentId === null ? ab : refs.get(parentId)!;
    for (const o of children(doc, parentId)) {
      const t = { name: o.name, x: o.x, y: o.y, rotation: o.rotation, scaleX: o.scaleX, scaleY: o.scaleY, opacity: o.opacity };
      let stroke;
      if (o.stroke) {
        const { effect, ...plain } = o.stroke;
        stroke = { ...plain, effect: undefined as ScriptEffect | undefined };
        if (effect?.kind === "dash") {
          dashScript ??= addEffectScript(file, "dash");
          const fx = ab.scriptEffect(dashScript, { dashLength: effect.dashLength, gapLength: effect.gapLength, offset: effect.offset });
          fxByObject.set(o.id, fx);
          stroke.effect = fx;
        }
      }
      const paint = { fill: o.fill ?? undefined, stroke };
      let ref: Ref;
      switch (o.kind) {
        case "group":
          ref = ab.node(parent, t);
          break;
        case "ellipse":
          ref = ab.ellipse(parent, { ...t, ...paint, width: o.width ?? 0, height: o.height ?? 0 });
          break;
        case "rect":
          ref = ab.rect(parent, { ...t, ...paint, width: o.width ?? 0, height: o.height ?? 0, radius: o.radius });
          break;
        case "polyline":
          ref = ab.polyline(parent, { ...t, ...paint, points: o.points ?? [], closed: o.closed });
          break;
      }
      refs.set(o.id, ref);
      if (o.kind === "group") add(o.id);
    }
  };
  add(null);

  // One interpolator per distinct curve.
  const curves = new Map<string, Ref>();
  const ease = (e: DocEase) => {
    if (e === "linear" || e === "hold") return e;
    const k = e.join(",");
    let r = curves.get(k);
    if (!r) curves.set(k, (r = ab.cubic(e[0], e[1], e[2], e[3])));
    return r;
  };

  const animByID = new Map<string, ReturnType<typeof ab.animation>>();
  for (const a of doc.animations) {
    const anim = ab.animation(a.name, { fps: a.fps, duration: a.duration, loop: a.loop });
    for (const t of a.tracks) {
      if (!t.keys.length) continue;
      const keys = t.keys.map((k) => ({ frame: k.frame, value: k.value, ease: ease(k.ease) }));
      if (isDashProp(t.prop)) anim.key(fxByObject.get(t.object)!.input(dashInputs[t.prop]), "inputValue", keys);
      else anim.key(refs.get(t.object)!, t.prop, keys);
    }
    animByID.set(a.id, anim);
  }

  for (const m of doc.machines) {
    const sm = ab.stateMachine(m.name);
    for (const l of m.layers) {
      const layer = sm.layer(l.name);
      const states = new Map(l.states.map((s) => [s.id, layer.play(animByID.get(s.animation)!)]));
      for (const t of l.transitions) {
        const from = t.from === "entry" ? layer.entry : t.from === "any" ? layer.any : states.get(t.from)!;
        from.to(states.get(t.to)!, { duration: t.duration });
      }
    }
  }
  return file;
}
