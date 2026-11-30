import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkDoc, docToRiv, emptyDoc, type Doc } from "../src/doc.ts";
import { cubicBezier, poseAt, trackValue } from "../src/evaluate.ts";
import { Type } from "../src/schema.ts";
import { decode } from "./decode.ts";

const stickman = JSON.parse(readFileSync(new URL("../examples/stickman.json", import.meta.url), "utf8")) as Doc;

test("the stick man document is valid and converts", () => {
  assert.deepEqual(checkDoc(stickman), []);
  const d = decode(docToRiv(stickman).encode());
  const count = (t: number) => d.objects.filter((o) => o.type === t).length;
  assert.equal(count(Type.Artboard), 1);
  assert.equal(count(Type.Shape), 13, "10 for the figure, 3 for the road");
  assert.equal(count(Type.KeyedObject), 10, "8 limb joints, the body, the road dashes' offset input");
  assert.equal(count(Type.CubicEaseInterpolator), 1, "every key using the same curve shares one interpolator");
  assert.equal(count(Type.StateMachine), 1);
});

test("the road dashes are an unsigned script effect with an animated offset", () => {
  const d = decode(docToRiv(stickman).encode());
  const scripts = d.objects.filter((o) => o.type === Type.ScriptAsset);
  assert.equal(scripts.length, 1);
  assert.equal(scripts[0].props.assetName, "riv-forge dash");
  const scriptAt = d.objects.indexOf(scripts[0]);
  const contents = d.objects[scriptAt + 1];
  assert.equal(contents.type, Type.FileAssetContents, "contents follow their asset");
  const bytes = contents.props.fileAssetBytes as unknown as Uint8Array;
  assert.equal(bytes[0], 0, "flags byte 0: unsigned");
  assert.ok(scriptAt < d.objects.findIndex((o) => o.type === Type.Artboard), "assets come before the artboard");
  const fx = d.objects.find((o) => o.type === Type.ScriptedPathEffect)!;
  assert.equal(fx.props.scriptAssetId, 0);
  const effect = stickman.objects.find((o) => o.id === "road-dashes")!.stroke!.effect!;
  const inputs = d.objects.filter((o) => o.type === Type.ScriptInputNumber).map((o) => [o.props.name, o.props.inputValue]);
  assert.deepEqual(inputs.map(([n]) => n), ["dashLength", "gapLength", "offset"]);
  assert.ok(Math.abs((inputs[0][1] as number) - effect.dashLength) < 1e-3);
  assert.ok(Math.abs((inputs[1][1] as number) - effect.gapLength) < 1e-3);
  const keyed = d.objects.filter((o) => o.type === Type.KeyedProperty).map((o) => o.props.propertyKey);
  assert.ok(keyed.includes(243), "the offset input (CustomPropertyNumber.propertyValue) is keyed");
});

test("the road loops seamlessly and only moves backward", () => {
  const walk = stickman.animations[0];
  const road = walk.tracks.find((t) => t.object === "road-dashes" && t.prop === "dashOffset")!;
  const { dashLength, gapLength } = stickman.objects.find((o) => o.id === "road-dashes")!.stroke!.effect!;
  const total = road.keys[road.keys.length - 1].value - road.keys[0].value;
  const periods = total / (dashLength + gapLength);
  assert.ok(Math.abs(periods - Math.round(periods)) < 0.01, `a whole number of dash periods per loop, got ${periods}`);
  for (let i = 1; i < road.keys.length; i++) assert.ok(road.keys[i].value >= road.keys[i - 1].value, `road moves backward at frame ${road.keys[i].frame}`);
});

test("conversion is deterministic", () => {
  assert.deepEqual(docToRiv(stickman).encode(), docToRiv(structuredClone(stickman)).encode());
});

test("checkDoc reports structural problems", () => {
  const doc = emptyDoc();
  doc.objects.push(
    { id: "a", parent: null, kind: "ellipse", name: "a", x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: null, stroke: null },
    { id: "b", parent: "a", kind: "polyline", name: "b", x: 0, y: 0, rotation: 0, scaleX: 1, scaleY: 1, opacity: 1, fill: null, stroke: null, points: [[0, 0]] },
  );
  doc.animations.push({ id: "m", name: "m", fps: 60, duration: 10, loop: "loop", tracks: [{ object: "zz", prop: "x", keys: [{ frame: 20, value: 0, ease: "linear" }] }] });
  doc.machines.push({ id: "s", name: "m", layers: [] });
  doc.animations[0].tracks.push({ object: "a", prop: "dashOffset", keys: [{ frame: 0, value: 0, ease: "linear" }] });
  doc.animations[0].tracks.push({ object: "a", prop: "y", keys: [{ frame: 2.5, value: 0, ease: "linear" }] });
  const errs = checkDoc(doc).join("\n");
  assert.match(errs, /only groups can have children/);
  assert.match(errs, /needs 2 points/);
  assert.match(errs, /missing object zz/);
  assert.match(errs, /outside 0\.\.10/);
  assert.match(errs, /same name as an animation/);
  assert.match(errs, /has no dash effect to animate/);
  assert.match(errs, /not a whole frame/);
  assert.throws(() => docToRiv(doc));
});

test("cubic-bezier easing matches CSS reference points", () => {
  assert.equal(cubicBezier(0.42, 0, 0.58, 1, 0), 0);
  assert.equal(cubicBezier(0.42, 0, 0.58, 1, 1), 1);
  assert.ok(Math.abs(cubicBezier(0.42, 0, 0.58, 1, 0.5) - 0.5) < 1e-4, "ease-in-out is symmetric");
  assert.ok(Math.abs(cubicBezier(0, 0, 1, 1, 0.3) - 0.3) < 1e-4, "straight curve is linear");
  assert.ok(cubicBezier(0.42, 0, 1, 1, 0.25) < 0.25, "ease-in starts slow");
});

test("track values: linear, hold, before first and after last key", () => {
  const keys = [
    { frame: 10, value: 0, ease: "linear" as const },
    { frame: 20, value: 10, ease: "hold" as const },
    { frame: 30, value: 30, ease: "linear" as const },
  ];
  assert.equal(trackValue(keys, 0), 0);
  assert.equal(trackValue(keys, 15), 5);
  assert.equal(trackValue(keys, 25), 10);
  assert.equal(trackValue(keys, 40), 30);
  const y = (f: number) => poseAt(stickman.animations[0], f).get("body")!.y!;
  assert.ok(y(12) < y(24) && y(42) < y(54), "body is higher mid-stance than at heel strike");
});
