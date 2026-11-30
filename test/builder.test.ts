import { test } from "node:test";
import assert from "node:assert/strict";
import { RivFile } from "../src/builder.ts";
import { Type } from "../src/schema.ts";
import { decode } from "./decode.ts";

function sample() {
  const file = new RivFile();
  const ab = file.artboard({ name: "A", width: 100, height: 100, background: 0xffffffff });
  const group = ab.node(ab, { name: "group", x: 50, y: 50 });
  const back = ab.rect(group, { name: "back", width: 10, height: 10, fill: { color: 0xff0000ff } });
  const front = ab.ellipse(group, { name: "front", width: 10, height: 10, stroke: { color: 0xff000000, thickness: 2 } });
  const ease = ab.cubic(0.42, 0, 0.58, 1);
  const anim = ab.animation("spin", { duration: 30, loop: "loop" });
  anim.key(group, "rotation", [
    { frame: 0, value: 0, ease },
    { frame: 30, value: 90 },
  ]);
  const layer = ab.stateMachine("main").layer("layer");
  layer.entry.to(layer.play(anim));
  return { file, group, back, front, ease };
}

test("objects created later come first in the file (Rive draws the first on top)", () => {
  const { file } = sample();
  const names = decode(file.encode())
    .objects.map((o) => o.props.name)
    .filter((n) => n === "front" || n === "back");
  assert.deepEqual(names, ["front", "back"]);
});

test("references resolve to artboard-local indices (artboard = 0)", () => {
  const { file, group, front, ease } = sample();
  const objs = decode(file.encode()).objects;
  const abAt = objs.findIndex((o) => o.type === Type.Artboard);
  const local = (i: number) => i - abAt;
  const at = (name: string) => objs.findIndex((o) => o.props.name === name);
  assert.equal(local(at("group")), group.index);
  assert.equal(objs[at("front")].props.parentId, group.index, "shape parent is the group");
  assert.equal(local(at("front")), front.index);
  const keyed = objs.find((o) => o.type === Type.KeyedObject)!;
  assert.equal(keyed.props.objectId, group.index);
  const key = objs.find((o) => o.type === Type.KeyFrameDouble && o.props.interpolationType === 2)!;
  assert.equal(key.props.interpolatorId, ease.index);
  assert.equal(objs[abAt + ease.index].type, Type.CubicEaseInterpolator);
});

test("rotation is degrees in the API and radians in the file", () => {
  const objs = decode(sample().file.encode()).objects;
  const keys = objs.filter((o) => o.type === Type.KeyFrameDouble);
  assert.equal(keys[0].props.keyFrameDoubleValue, 0);
  assert.ok(Math.abs((keys[1].props.keyFrameDoubleValue as number) - Math.PI / 2) < 1e-6);
});

test("state machine: entry transition targets the animation state", () => {
  const objs = decode(sample().file.encode()).objects;
  const layerAt = objs.findIndex((o) => o.type === Type.StateMachineLayer);
  const states = objs.slice(layerAt + 1).filter((o) => o.type !== Type.StateTransition);
  assert.deepEqual(
    states.map((s) => s.type),
    [Type.EntryState, Type.AnyState, Type.ExitState, Type.AnimationState],
  );
  const entryTransition = objs[layerAt + 2];
  assert.equal(entryTransition.type, Type.StateTransition);
  assert.equal(entryTransition.props.stateToId, 3);
});

test("keys outside the animation and foreign parents are rejected", () => {
  const file = new RivFile();
  const ab = file.artboard({ name: "A", width: 10, height: 10 });
  const n = ab.node(ab);
  assert.throws(() => ab.animation("a", { duration: 10 }).key(n, "x", [{ frame: 11, value: 0 }]));
  const other = new RivFile().artboard({ name: "B", width: 10, height: 10 });
  assert.throws(() => ab.node(other.node(other)));
});
