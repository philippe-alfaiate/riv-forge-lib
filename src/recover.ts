/**
 * Recover a riv-forge project document from a .riv file riv-forge exported.
 *
 * A .riv file keeps what the runtime needs, so the project comes back with its
 * shapes, colors, effects, keyframes, easing and state machines. Object ids are
 * rebuilt from names (a .riv file has no ids). Only files written by
 * riv-forge-lib can be read; anything else is refused with UnsupportedRiv.
 */
import { DOC_VERSION, emptyDoc, type Cap, type Doc, type DocEase, type DocObject, type DocProp, type Join, type ObjKind } from "./doc.ts";
import { effects } from "./effects.ts";
import { readRiv, typeNameOf, UnsupportedRiv, type ReadObject } from "./read.ts";
import { Interpolation, Loop, Prop, StrokeCap, StrokeJoin, Type } from "./schema.ts";

export { UnsupportedRiv } from "./read.ts";

const DEG = 180 / Math.PI;
const SHAPE_PATHS = new Set<number>([Type.Ellipse, Type.Rectangle, Type.PointsPath]);
const COMPONENTS = new Set<number>([
  Type.Node, Type.Shape, Type.Ellipse, Type.Rectangle, Type.PointsPath, Type.StraightVertex,
  Type.Fill, Type.Stroke, Type.SolidColor, Type.ScriptedPathEffect, Type.ScriptInputNumber, Type.CubicEaseInterpolator,
]);
const keyedProp: Record<number, DocProp> = {
  [Prop.x[0]]: "x",
  [Prop.y[0]]: "y",
  [Prop.rotation[0]]: "rotation",
  [Prop.scaleX[0]]: "scaleX",
  [Prop.scaleY[0]]: "scaleY",
  [Prop.opacity[0]]: "opacity",
  [Prop.pathWidth[0]]: "width",
  [Prop.pathHeight[0]]: "height",
  [Prop.thickness[0]]: "thickness",
};
const dashPropOfInput: Record<string, DocProp> = { dashLength: "dashLength", gapLength: "dashGap", offset: "dashOffset" };
const invert = <T extends Record<string, number>>(o: T) => Object.fromEntries(Object.entries(o).map(([k, v]) => [v, k]));
const capOf = invert(StrokeCap) as Record<number, Cap>;
const joinOf = invert(StrokeJoin) as Record<number, Join>;
const loopOf = invert(Loop) as Record<number, Doc["animations"][number]["loop"]>;

export interface Recovered {
  doc: Doc;
  /** What could not come back exactly (empty for a riv-forge export). */
  notes: string[];
}

const num = (o: ReadObject | undefined, p: keyof ReadObject["props"], fallback: number) => {
  const v = o?.props[p];
  return typeof v === "number" ? v : fallback;
};
const str = (o: ReadObject | undefined, p: keyof ReadObject["props"]) => {
  const v = o?.props[p];
  return typeof v === "string" ? v : undefined;
};

export function recoverDoc(bytes: Uint8Array): Recovered {
  const file = readRiv(bytes);
  const notes: string[] = [];
  const objs = file.objects;
  if (objs[0]?.type !== Type.Backboard) throw new UnsupportedRiv("the file does not start with a backboard");

  // ---- file-level scripts ----------------------------------------------------
  let i = 1;
  const scripts: string[] = [];
  while (objs[i]?.type === Type.ScriptAsset) {
    const name = str(objs[i], "assetName") ?? "";
    const contents = objs[i + 1];
    if (contents?.type !== Type.FileAssetContents) throw new UnsupportedRiv(`script "${name}" has no contents`);
    if (name !== effects.dash.name) throw new UnsupportedRiv(`it contains a script ("${name}") that riv-forge does not write`);
    scripts.push(name);
    i += 2;
  }

  // ---- artboard and its components ---------------------------------------------
  const abObj = objs[i];
  if (abObj?.type !== Type.Artboard) throw new UnsupportedRiv("no artboard found");
  if (objs.slice(i + 1).some((o) => o.type === Type.Artboard)) throw new UnsupportedRiv("riv-forge files have a single artboard");
  const comps: ReadObject[] = [abObj]; // artboard-local index: the artboard is 0
  i++;
  while (i < objs.length && COMPONENTS.has(objs[i].type)) comps.push(objs[i++]);

  const doc = emptyDoc();
  doc.version = DOC_VERSION;
  doc.artboard = {
    name: str(abObj, "name") ?? "Artboard",
    width: num(abObj, "width", 400),
    height: num(abObj, "height", 400),
    background: null,
  };
  const parentOf = (o: ReadObject) => num(o, "parentId", -1);
  const childrenOf = new Map<number, number[]>();
  comps.forEach((o, idx) => {
    if (idx === 0 || !("parentId" in o.props)) return;
    const p = parentOf(o);
    if (!childrenOf.has(p)) childrenOf.set(p, []);
    childrenOf.get(p)!.push(idx);
  });
  const kids = (idx: number, type?: number) => (childrenOf.get(idx) ?? []).filter((c) => type === undefined || comps[c].type === type);
  const colorUnder = (paintIdx: number) => num(comps[kids(paintIdx, Type.SolidColor)[0]], "colorValue", 0xff747474) >>> 0;

  // The artboard's own fill is its background.
  const abFill = kids(0, Type.Fill)[0];
  if (abFill !== undefined) doc.artboard.background = colorUnder(abFill);

  // Ids from names, unique.
  const used = new Set<string>();
  const idFor = (name: string | undefined, kind: string) => {
    let base = (name ?? "").trim() || kind;
    let id = base;
    for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    used.add(id);
    return id;
  };

  const docIdOfIndex = new Map<number, string>();
  const inputTarget = new Map<number, { object: string; prop: DocProp }>();

  // The file lists later siblings first (Rive draws the first on top): walk the
  // tree and restore creation order by reversing each sibling list.
  const visit = (parentIdx: number, parentId: string | null) => {
    const sibs = kids(parentIdx).filter((c) => comps[c].type === Type.Node || comps[c].type === Type.Shape).reverse();
    for (const c of sibs) {
      const o = comps[c];
      const base = {
        parent: parentId,
        name: str(o, "name") ?? "",
        x: num(o, "x", 0),
        y: num(o, "y", 0),
        rotation: num(o, "rotation", 0) * DEG,
        scaleX: num(o, "scaleX", 1),
        scaleY: num(o, "scaleY", 1),
        opacity: num(o, "opacity", 1),
        fill: null,
        stroke: null,
      };
      let obj: DocObject;
      if (o.type === Type.Node) {
        obj = { ...base, id: idFor(base.name, "group"), kind: "group" };
      } else {
        const pathIdx = kids(c).find((k) => SHAPE_PATHS.has(comps[k].type));
        if (pathIdx === undefined) throw new UnsupportedRiv(`shape "${base.name}" has no path riv-forge writes`);
        const path = comps[pathIdx];
        const kind: ObjKind = path.type === Type.Ellipse ? "ellipse" : path.type === Type.Rectangle ? "rect" : "polyline";
        obj = { ...base, id: idFor(base.name, kind), kind };
        if (kind === "polyline") {
          obj.points = kids(pathIdx, Type.StraightVertex).map((v) => [num(comps[v], "vertexX", 0), num(comps[v], "vertexY", 0)]);
          obj.closed = comps[pathIdx].props.isClosed === true;
        } else {
          obj.width = num(path, "pathWidth", 0);
          obj.height = num(path, "pathHeight", 0);
          if (kind === "rect") obj.radius = num(path, "cornerRadiusTL", 0);
        }
        const fill = kids(c, Type.Fill)[0];
        if (fill !== undefined) obj.fill = { color: colorUnder(fill) };
        const strokeIdx = kids(c, Type.Stroke)[0];
        if (strokeIdx !== undefined) {
          const s = comps[strokeIdx];
          obj.stroke = {
            color: colorUnder(strokeIdx),
            thickness: num(s, "thickness", 1),
            cap: capOf[num(s, "cap", 0)] ?? "butt",
            join: joinOf[num(s, "join", 0)] ?? "miter",
          };
          const fxIdx = kids(strokeIdx, Type.ScriptedPathEffect)[0];
          if (fxIdx !== undefined) {
            const inputs: Record<string, number> = { ...effects.dash.inputs };
            for (const inIdx of kids(fxIdx, Type.ScriptInputNumber)) {
              const name = str(comps[inIdx], "name") ?? "";
              inputs[name] = num(comps[inIdx], "inputValue", 0);
              if (dashPropOfInput[name]) inputTarget.set(inIdx, { object: obj.id, prop: dashPropOfInput[name] });
            }
            obj.stroke.effect = { kind: "dash", dashLength: inputs.dashLength, gapLength: inputs.gapLength, offset: inputs.offset };
          }
        }
      }
      doc.objects.push(obj);
      docIdOfIndex.set(c, obj.id);
      if (o.type === Type.Node) visit(c, obj.id);
    }
  };
  visit(0, null);

  // ---- animations --------------------------------------------------------------
  const animIds: string[] = [];
  while (objs[i]?.type === Type.LinearAnimation) {
    const a = objs[i++];
    const name = str(a, "animationName") ?? "animation";
    const anim = {
      id: idFor(name, "anim"),
      name,
      fps: num(a, "fps", 60),
      duration: num(a, "duration", 60),
      loop: loopOf[num(a, "loopValue", 0)] ?? "oneShot",
      tracks: [] as Doc["animations"][number]["tracks"],
    };
    animIds.push(anim.id);
    while (objs[i]?.type === Type.KeyedObject) {
      const target = num(objs[i++], "objectId", -1);
      while (objs[i]?.type === Type.KeyedProperty) {
        const key = num(objs[i++], "propertyKey", -1);
        let object = docIdOfIndex.get(target);
        let prop: DocProp | undefined = keyedProp[key];
        if (key === Prop.inputValue[0]) ({ object, prop } = inputTarget.get(target) ?? { object: undefined, prop: undefined });
        const keys: Doc["animations"][number]["tracks"][number]["keys"] = [];
        while (objs[i]?.type === Type.KeyFrameDouble) {
          const kf = objs[i++];
          const type = num(kf, "interpolationType", Interpolation.hold);
          let ease: DocEase = type === Interpolation.cubic ? "linear" : type === Interpolation.linear ? "linear" : "hold";
          if (type === Interpolation.cubic) {
            const c = comps[num(kf, "interpolatorId", -1)];
            if (c?.type !== Type.CubicEaseInterpolator) throw new UnsupportedRiv("a keyframe's easing curve is missing");
            ease = [num(c, "x1", 0.42), num(c, "y1", 0), num(c, "x2", 0.58), num(c, "y2", 1)];
          }
          const value = num(kf, "keyFrameDoubleValue", 0);
          keys.push({ frame: num(kf, "frame", 0), value: prop === "rotation" ? value * DEG : value, ease });
        }
        if (!object || !prop) {
          notes.push(`${name}: skipped keys for ${typeNameOf(comps[target]?.type ?? -1)} property ${key}`);
          continue;
        }
        anim.tracks.push({ object, prop, keys });
      }
    }
    doc.animations.push(anim);
  }

  // ---- state machines -------------------------------------------------------------
  while (objs[i]?.type === Type.StateMachine) {
    const m = objs[i++];
    const name = str(m, "animationName") ?? "State Machine";
    const machine = { id: idFor(name, "machine"), name, layers: [] as Doc["machines"][number]["layers"] };
    while (objs[i]?.type === Type.StateMachineLayer) {
      const layer = { name: str(objs[i++], "smComponentName") ?? "Layer", states: [] as { id: string; animation: string }[], transitions: [] as { from: string; to: string; duration: number }[] };
      const stateIds: string[] = []; // by state index: "entry", "any", "exit" or a state id
      const pending: { from: string; to: number; duration: number }[] = [];
      while (objs[i] && [Type.EntryState, Type.AnyState, Type.ExitState, Type.AnimationState].includes(objs[i].type as never)) {
        const st = objs[i++];
        let id: string;
        if (st.type === Type.EntryState) id = "entry";
        else if (st.type === Type.AnyState) id = "any";
        else if (st.type === Type.ExitState) id = "exit";
        else {
          id = idFor(`state`, "state");
          layer.states.push({ id, animation: animIds[num(st, "animationId", 0)] });
        }
        stateIds.push(id);
        while (objs[i]?.type === Type.StateTransition) {
          const t = objs[i++];
          pending.push({ from: id, to: num(t, "stateToId", 0), duration: num(t, "transitionDuration", 0) });
        }
      }
      for (const t of pending) {
        const to = stateIds[t.to];
        if (!to || to === "entry" || to === "any" || to === "exit" || t.from === "exit") {
          notes.push(`${name}: skipped a transition riv-forge cannot show`);
          continue;
        }
        layer.transitions.push({ from: t.from, to, duration: t.duration });
      }
      machine.layers.push(layer);
    }
    doc.machines.push(machine);
  }

  if (i < objs.length) throw new UnsupportedRiv(`unexpected ${typeNameOf(objs[i].type)} at the end of the file`);
  if (scripts.length && !doc.objects.some((o) => o.stroke?.effect)) notes.push("the file has a script that no stroke uses");
  return { doc, notes };
}
