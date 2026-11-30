import { encodeRiv, type PropValue, type RivObject } from "./encode.ts";
import {
  Animatable,
  Interpolation,
  Loop,
  StrokeCap,
  StrokeJoin,
  Type,
  type AnimatableName,
  type PropName,
} from "./schema.ts";

/**
 * A handle to an object inside an artboard. Its artboard-local index is only
 * known once the artboard is laid out for encoding.
 */
export class Ref {
  /** @internal set during layout */
  index = -1;
  readonly label: string;
  constructor(label: string) {
    this.label = label;
  }
}

export interface TransformOpts {
  name?: string;
  x?: number;
  y?: number;
  /** Degrees, clockwise (screen y points down). */
  rotation?: number;
  scaleX?: number;
  scaleY?: number;
  opacity?: number;
}

export interface FillOpts {
  color: number;
}

export interface StrokeOpts {
  color: number;
  thickness?: number;
  cap?: keyof typeof StrokeCap;
  join?: keyof typeof StrokeJoin;
  /** A scripted path effect (see RivFile.script and Artboard.scriptEffect). */
  effect?: ScriptEffect;
}

/** A Luau script stored in the file (a file-level asset). */
export class ScriptAsset {
  readonly index: number;
  readonly name: string;
  readonly bytecode: Uint8Array;
  constructor(index: number, name: string, bytecode: Uint8Array) {
    this.index = index;
    this.name = name;
    this.bytecode = bytecode;
  }
}

/**
 * A scripted path effect instance for one stroke. Its number inputs become
 * fields of the script's `self`; key them with `input(name)` and "inputValue".
 */
export class ScriptEffect {
  readonly script: ScriptAsset;
  readonly inputs: [string, number, Ref][];
  /** @internal set when a stroke uses it */
  used = false;
  constructor(script: ScriptAsset, inputs: Record<string, number>) {
    this.script = script;
    this.inputs = Object.entries(inputs).map(([name, value]) => [name, value, new Ref(`input ${name}`)]);
  }
  input(name: string): Ref {
    const found = this.inputs.find(([n]) => n === name);
    if (!found) throw new Error(`effect has no input ${name}`);
    return found[2];
  }
}

export interface PaintOpts {
  fill?: FillOpts;
  stroke?: StrokeOpts;
}

/** A keyframe: frame number, value, and the easing used from this key to the next. */
export interface Key {
  frame: number;
  value: number;
  ease?: Ease;
}

/** "linear", "hold", or a cubic interpolator made with Artboard.cubic(). */
export type Ease = "linear" | "hold" | Ref;

const DEG = Math.PI / 180;

/** A property value, or a reference resolved to an index at encode time. */
type Val = PropValue | Ref;
type Props = [PropName, Val][];

interface Rec {
  type: number;
  ref: Ref;
  props: Props;
}

/**
 * A unit of the scene tree: one node, or one shape with its path, vertices
 * and paints. Blocks keep their records together and in order.
 */
interface Block {
  head: Ref;
  recs: Rec[];
  children: Block[];
}

function transformProps(o: TransformOpts): Props {
  const p: Props = [];
  if (o.name) p.push(["name", o.name]);
  if (o.x) p.push(["x", o.x]);
  if (o.y) p.push(["y", o.y]);
  if (o.rotation) p.push(["rotation", o.rotation * DEG]);
  if (o.scaleX !== undefined && o.scaleX !== 1) p.push(["scaleX", o.scaleX]);
  if (o.scaleY !== undefined && o.scaleY !== 1) p.push(["scaleY", o.scaleY]);
  if (o.opacity !== undefined && o.opacity !== 1) p.push(["opacity", o.opacity]);
  return p;
}

export class Animation {
  /** target -> property name -> keys */
  readonly tracks = new Map<Ref, Map<AnimatableName, Key[]>>();
  readonly index: number;
  readonly name: string;
  readonly fps: number;
  readonly duration: number;
  readonly loop: keyof typeof Loop;
  constructor(index: number, name: string, fps: number, duration: number, loop: keyof typeof Loop) {
    this.index = index;
    this.name = name;
    this.fps = fps;
    this.duration = duration;
    this.loop = loop;
  }

  /** Key a property of an object. Rotation values are in degrees. */
  key(target: Ref, prop: AnimatableName, keys: Key[]): this {
    let byProp = this.tracks.get(target);
    if (!byProp) this.tracks.set(target, (byProp = new Map()));
    const sorted = [...keys].sort((a, b) => a.frame - b.frame);
    for (const k of sorted) {
      if (k.frame < 0 || k.frame > this.duration) throw new RangeError(`${this.name}: frame ${k.frame} outside 0..${this.duration}`);
    }
    byProp.set(prop, sorted);
    return this;
  }
}

export class State {
  readonly transitions: { to: State; duration: number; exitTime?: number }[] = [];
  readonly index: number;
  readonly type: number;
  readonly animation?: Animation;
  constructor(index: number, type: number, animation?: Animation) {
    this.index = index;
    this.type = type;
    this.animation = animation;
  }

  /** Add a transition. duration is in milliseconds. */
  to(target: State, opts: { duration?: number; exitTime?: number } = {}): this {
    this.transitions.push({ to: target, duration: opts.duration ?? 0, exitTime: opts.exitTime });
    return this;
  }
}

export class Layer {
  readonly states: State[] = [];
  readonly entry: State;
  readonly any: State;
  readonly exit: State;
  readonly name: string;
  constructor(name: string) {
    this.name = name;
    this.entry = this.add(Type.EntryState);
    this.any = this.add(Type.AnyState);
    this.exit = this.add(Type.ExitState);
  }
  private add(type: number, animation?: Animation): State {
    const s = new State(this.states.length, type, animation);
    this.states.push(s);
    return s;
  }
  /** A state that plays an animation. */
  play(animation: Animation): State {
    return this.add(Type.AnimationState, animation);
  }
}

export class StateMachine {
  readonly layers: Layer[] = [];
  readonly name: string;
  constructor(name: string) {
    this.name = name;
  }
  layer(name: string): Layer {
    const l = new Layer(name);
    this.layers.push(l);
    return l;
  }
}

/**
 * An artboard. Drawing order follows SVG: objects created later draw on top.
 * (Rive draws the first object in the file on top, so siblings are written in
 * reverse.)
 */
export class Artboard extends Ref {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  private readonly root: Block;
  private readonly blocks = new Map<Ref, Block>();
  private readonly interpolators: Rec[] = [];
  private readonly animations: Animation[] = [];
  private readonly machines: StateMachine[] = [];

  constructor(name: string, width: number, height: number, background?: number) {
    super(name);
    this.name = name;
    this.width = width;
    this.height = height;
    this.root = { head: this, recs: [], children: [] };
    this.blocks.set(this, this.root);
    if (background !== undefined) {
      // The artboard's own fill is part of the artboard block.
      this.paintRecs(this, { fill: { color: background } }, this.root.recs);
    }
  }

  private block(parent: Ref, head: Ref, recs: Rec[]): Ref {
    const p = this.blocks.get(parent);
    if (!p) throw new Error(`parent ${parent.label} is not a node or shape of artboard ${this.name}`);
    const b: Block = { head, recs, children: [] };
    p.children.push(b);
    this.blocks.set(head, b);
    return head;
  }

  private paintRecs(parent: Ref, p: PaintOpts, out: Rec[]): void {
    if (p.fill) {
      const fill = new Ref("fill");
      out.push({ type: Type.Fill, ref: fill, props: [["parentId", parent]] });
      out.push({ type: Type.SolidColor, ref: new Ref("color"), props: [["parentId", fill], ["colorValue", p.fill.color]] });
    }
    if (p.stroke) {
      const s = p.stroke;
      const stroke = new Ref("stroke");
      const props: Props = [["parentId", parent], ["thickness", s.thickness ?? 1]];
      if (s.cap) props.push(["cap", StrokeCap[s.cap]]);
      if (s.join) props.push(["join", StrokeJoin[s.join]]);
      out.push({ type: Type.Stroke, ref: stroke, props });
      out.push({ type: Type.SolidColor, ref: new Ref("color"), props: [["parentId", stroke], ["colorValue", s.color]] });
      if (s.effect) {
        if (s.effect.used) throw new Error("a ScriptEffect can only be used by one stroke");
        s.effect.used = true;
        const fx = new Ref("effect");
        out.push({ type: Type.ScriptedPathEffect, ref: fx, props: [["parentId", stroke], ["scriptAssetId", s.effect.script.index]] });
        for (const [name, value, ref] of s.effect.inputs) {
          out.push({ type: Type.ScriptInputNumber, ref, props: [["name", name], ["parentId", fx], ["inputValue", value]] });
        }
      }
    }
  }

  private shape(parent: Ref, o: TransformOpts & PaintOpts, path: (shape: Ref) => Rec[]): Ref {
    const shape = new Ref(o.name ?? "shape");
    const recs: Rec[] = [{ type: Type.Shape, ref: shape, props: [["parentId", parent], ...transformProps(o)] }];
    recs.push(...path(shape));
    this.paintRecs(shape, o, recs);
    return this.block(parent, shape, recs);
  }

  /** An empty group that other objects can be parented to. */
  node(parent: Ref, o: TransformOpts = {}): Ref {
    const ref = new Ref(o.name ?? "node");
    return this.block(parent, ref, [{ type: Type.Node, ref, props: [["parentId", parent], ...transformProps(o)] }]);
  }

  /** An ellipse centred on (x, y). */
  ellipse(parent: Ref, o: TransformOpts & PaintOpts & { width: number; height: number }): Ref {
    return this.shape(parent, o, (shape) => [
      { type: Type.Ellipse, ref: new Ref("ellipse"), props: [["parentId", shape], ["pathWidth", o.width], ["pathHeight", o.height]] },
    ]);
  }

  /** A rectangle centred on (x, y). */
  rect(parent: Ref, o: TransformOpts & PaintOpts & { width: number; height: number; radius?: number }): Ref {
    return this.shape(parent, o, (shape) => {
      const props: Props = [["parentId", shape], ["pathWidth", o.width], ["pathHeight", o.height]];
      if (o.radius) props.push(["cornerRadiusTL", o.radius]);
      return [{ type: Type.Rectangle, ref: new Ref("rect"), props }];
    });
  }

  /** A polyline (or polygon with closed: true) through points in the shape's space. */
  polyline(parent: Ref, o: TransformOpts & PaintOpts & { points: [number, number][]; closed?: boolean }): Ref {
    if (o.points.length < 2) throw new RangeError("polyline needs at least 2 points");
    return this.shape(parent, o, (shape) => {
      const path = new Ref("path");
      const recs: Rec[] = [
        { type: Type.PointsPath, ref: path, props: o.closed ? [["parentId", shape], ["isClosed", true]] : [["parentId", shape]] },
      ];
      for (const [x, y] of o.points) {
        recs.push({ type: Type.StraightVertex, ref: new Ref("vertex"), props: [["parentId", path], ["vertexX", x], ["vertexY", y]] });
      }
      return recs;
    });
  }

  /** A scripted path effect for a stroke: pass it as StrokeOpts.effect. */
  scriptEffect(script: ScriptAsset, inputs: Record<string, number>): ScriptEffect {
    return new ScriptEffect(script, inputs);
  }

  /** A cubic bezier easing curve, like CSS cubic-bezier(x1, y1, x2, y2). */
  cubic(x1: number, y1: number, x2: number, y2: number): Ref {
    const ref = new Ref(`cubic(${x1},${y1},${x2},${y2})`);
    this.interpolators.push({ type: Type.CubicEaseInterpolator, ref, props: [["x1", x1], ["y1", y1], ["x2", x2], ["y2", y2]] });
    return ref;
  }

  animation(name: string, o: { fps?: number; duration: number; loop?: keyof typeof Loop }): Animation {
    const a = new Animation(this.animations.length, name, o.fps ?? 60, o.duration, o.loop ?? "loop");
    this.animations.push(a);
    return a;
  }

  stateMachine(name: string): StateMachine {
    const m = new StateMachine(name);
    this.machines.push(m);
    return m;
  }

  /** Order components: depth-first, later siblings first (they draw on top). */
  private layout(): Rec[] {
    const out: Rec[] = [];
    const walk = (b: Block) => {
      out.push(...b.recs);
      for (let i = b.children.length - 1; i >= 0; i--) walk(b.children[i]);
    };
    walk(this.root);
    out.push(...this.interpolators);
    // The artboard record is index 0, so components start at 1.
    this.index = 0;
    out.forEach((r, i) => (r.ref.index = i + 1));
    return out;
  }

  private resolve(props: Props): [PropName, PropValue][] {
    return props.map(([k, v]) => {
      if (v instanceof Ref) {
        if (v.index < 0) throw new Error(`${k} refers to ${v.label}, which is not in artboard ${this.name}`);
        return [k, v.index];
      }
      return [k, v];
    });
  }

  /** The artboard's records: the artboard, its components, animations, state machines. */
  records(): RivObject[] {
    const comps = this.layout();
    const out: RivObject[] = [];
    const ab: Props = [["name", this.name], ["width", this.width], ["height", this.height]];
    if (this.machines.length) ab.push(["defaultStateMachineId", 0]);
    out.push({ type: Type.Artboard, props: this.resolve(ab) });
    for (const r of comps) out.push({ type: r.type, props: this.resolve(r.props) });

    for (const a of this.animations) {
      out.push({
        type: Type.LinearAnimation,
        props: [["animationName", a.name], ["fps", a.fps], ["duration", a.duration], ["loopValue", Loop[a.loop]]],
      });
      for (const [target, byProp] of a.tracks) {
        out.push({ type: Type.KeyedObject, props: this.resolve([["objectId", target]]) });
        for (const [prop, keys] of byProp) {
          out.push({ type: Type.KeyedProperty, props: [["propertyKey", Animatable[prop][0]]] });
          for (const k of keys) {
            const kp: Props = [["frame", k.frame]];
            const ease = k.ease ?? "linear";
            if (ease === "hold") kp.push(["interpolationType", Interpolation.hold]);
            else if (ease === "linear") kp.push(["interpolationType", Interpolation.linear]);
            else kp.push(["interpolationType", Interpolation.cubic], ["interpolatorId", ease]);
            kp.push(["keyFrameDoubleValue", prop === "rotation" ? k.value * DEG : k.value]);
            out.push({ type: Type.KeyFrameDouble, props: this.resolve(kp) });
          }
        }
      }
    }

    for (const m of this.machines) {
      out.push({ type: Type.StateMachine, props: [["animationName", m.name]] });
      for (const l of m.layers) {
        out.push({ type: Type.StateMachineLayer, props: [["smComponentName", l.name]] });
        for (const s of l.states) {
          out.push({ type: s.type, props: s.animation ? [["animationId", s.animation.index]] : [] });
          for (const t of s.transitions) {
            const tp: [PropName, PropValue][] = [["stateToId", t.to.index]];
            if (t.duration) tp.push(["transitionDuration", t.duration]);
            if (t.exitTime !== undefined) tp.push(["exitTime", t.exitTime]);
            out.push({ type: Type.StateTransition, props: tp });
          }
        }
      }
    }
    return out;
  }
}

export class RivFile {
  private readonly artboards: Artboard[] = [];
  private readonly scripts: ScriptAsset[] = [];

  /**
   * Store a compiled Luau script (bytecode from luau-compile) in the file.
   * Scripts are unsigned: only runtimes that accept unsigned scripts run them
   * (see riv-runtime-kit); official runtimes load the file without them.
   */
  script(name: string, bytecode: Uint8Array): ScriptAsset {
    const s = new ScriptAsset(this.scripts.length, name, bytecode);
    this.scripts.push(s);
    return s;
  }

  artboard(o: { name: string; width: number; height: number; background?: number }): Artboard {
    const a = new Artboard(o.name, o.width, o.height, o.background);
    this.artboards.push(a);
    return a;
  }

  records(): RivObject[] {
    const assets: RivObject[] = this.scripts.flatMap((s) => {
      // In-band contents: [flags = 0 (unsigned)] + bytecode.
      const bytes = new Uint8Array(s.bytecode.length + 1);
      bytes.set(s.bytecode, 1);
      return [
        { type: Type.ScriptAsset, props: [["assetName", s.name]] as [PropName, PropValue][] },
        { type: Type.FileAssetContents, props: [["fileAssetBytes", bytes]] as [PropName, PropValue][] },
      ];
    });
    return [{ type: Type.Backboard, props: [] }, ...assets, ...this.artboards.flatMap((a) => a.records())];
  }

  encode(): Uint8Array {
    return encodeRiv(this.records());
  }
}
