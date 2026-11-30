/**
 * The subset of the Rive core schema riv-forge-lib writes.
 *
 * Keys come from rive-runtime's generated headers
 * (include/rive/generated/**_base.hpp, MIT). The runtime reads files of
 * major version 7.
 */

export const FORMAT_MAJOR = 7;
export const FORMAT_MINOR = 0;

/** Field encodings, as numbered in the header's property table of contents. */
export const Field = {
  Uint: 0, // varuint; also used for ids and enums
  String: 1, // varuint length + UTF-8 bytes
  Double: 2, // float32 LE
  Color: 3, // uint32 LE, 0xAARRGGBB
  Bool: 4, // one byte; listed as Uint in the table of contents
  Bytes: 5, // varuint length + raw bytes; listed as String in the table of contents
} as const;
export type Field = (typeof Field)[keyof typeof Field];

/** Object type keys. */
export const Type = {
  Artboard: 1,
  Node: 2,
  Shape: 3,
  Ellipse: 4,
  StraightVertex: 5,
  Rectangle: 7,
  PointsPath: 16,
  SolidColor: 18,
  Fill: 20,
  Backboard: 23,
  Stroke: 24,
  KeyedObject: 25,
  KeyedProperty: 26,
  CubicEaseInterpolator: 28,
  KeyFrameDouble: 30,
  LinearAnimation: 31,
  KeyFrameColor: 37,
  StateMachine: 53,
  StateMachineNumber: 56,
  StateMachineLayer: 57,
  StateMachineTrigger: 58,
  StateMachineBool: 59,
  AnimationState: 61,
  AnyState: 62,
  EntryState: 63,
  ExitState: 64,
  StateTransition: 65,
  FileAssetContents: 106,
  ScriptAsset: 529,
  ScriptInputNumber: 611,
  ScriptedPathEffect: 640,
} as const;

/** Property keys with their field encoding. */
export const Prop = {
  // Component
  name: [4, Field.String],
  parentId: [5, Field.Uint],
  // LayoutComponent / Artboard
  width: [7, Field.Double],
  height: [8, Field.Double],
  clip: [196, Field.Bool],
  originX: [11, Field.Double],
  originY: [12, Field.Double],
  defaultStateMachineId: [236, Field.Uint],
  // Node / TransformComponent / WorldTransformComponent
  x: [13, Field.Double],
  y: [14, Field.Double],
  rotation: [15, Field.Double],
  scaleX: [16, Field.Double],
  scaleY: [17, Field.Double],
  opacity: [18, Field.Double],
  // ParametricPath
  pathWidth: [20, Field.Double],
  pathHeight: [21, Field.Double],
  pathOriginX: [123, Field.Double],
  pathOriginY: [124, Field.Double],
  // Rectangle
  cornerRadiusTL: [31, Field.Double],
  // PointsCommonPath
  isClosed: [32, Field.Bool],
  // Vertex / StraightVertex
  vertexX: [24, Field.Double],
  vertexY: [25, Field.Double],
  vertexRadius: [26, Field.Double],
  // ShapePaint / Fill / Stroke
  isVisible: [41, Field.Bool],
  fillRule: [40, Field.Uint],
  thickness: [47, Field.Double],
  cap: [48, Field.Uint],
  join: [49, Field.Uint],
  transformAffectsStroke: [50, Field.Bool],
  // SolidColor
  colorValue: [37, Field.Color],
  // Animation / LinearAnimation
  animationName: [55, Field.String],
  fps: [56, Field.Uint],
  duration: [57, Field.Uint],
  speed: [58, Field.Double],
  loopValue: [59, Field.Uint],
  // KeyedObject / KeyedProperty / KeyFrame
  objectId: [51, Field.Uint],
  propertyKey: [53, Field.Uint],
  frame: [67, Field.Uint],
  interpolationType: [68, Field.Uint],
  interpolatorId: [69, Field.Uint],
  keyFrameDoubleValue: [70, Field.Double],
  keyFrameColorValue: [88, Field.Color],
  // CubicInterpolator
  x1: [63, Field.Double],
  y1: [64, Field.Double],
  x2: [65, Field.Double],
  y2: [66, Field.Double],
  // StateMachine parts
  smComponentName: [138, Field.String],
  inputNumberValue: [140, Field.Double],
  inputBoolValue: [141, Field.Bool],
  animationId: [149, Field.Uint],
  stateToId: [151, Field.Uint],
  transitionFlags: [152, Field.Uint],
  transitionDuration: [158, Field.Uint],
  exitTime: [160, Field.Uint],
  // Assets (file-level, before the artboards)
  assetName: [203, Field.String],
  fileAssetBytes: [212, Field.Bytes],
  isModule: [914, Field.Bool],
  // Scripts: ScriptedPathEffect on a stroke, ScriptInputNumber under it
  scriptAssetId: [912, Field.Uint],
  inputValue: [243, Field.Double],
} as const satisfies Record<string, readonly [number, Field]>;

export type PropName = keyof typeof Prop;

/** Property keys an animation can key, by friendly name. */
export const Animatable = {
  x: Prop.x,
  y: Prop.y,
  rotation: Prop.rotation,
  scaleX: Prop.scaleX,
  scaleY: Prop.scaleY,
  opacity: Prop.opacity,
  width: Prop.pathWidth,
  height: Prop.pathHeight,
  thickness: Prop.thickness,
  vertexX: Prop.vertexX,
  vertexY: Prop.vertexY,
  /** a script input's value (ScriptInputNumber) */
  inputValue: Prop.inputValue,
} as const;

export type AnimatableName = keyof typeof Animatable;

export const Loop = { oneShot: 0, loop: 1, pingPong: 2 } as const;
export const Interpolation = { hold: 0, linear: 1, cubic: 2 } as const;
export const StrokeCap = { butt: 0, round: 1, square: 2 } as const;
export const StrokeJoin = { miter: 0, round: 1, bevel: 2 } as const;
