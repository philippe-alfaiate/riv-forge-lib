import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { checkDoc, docToRiv, type Doc } from "../src/doc.ts";
import { recoverDoc, UnsupportedRiv } from "../src/recover.ts";
import { encodeRiv } from "../src/encode.ts";
import { Type } from "../src/schema.ts";

const stickman = JSON.parse(readFileSync(new URL("../examples/stickman.json", import.meta.url), "utf8")) as Doc;

test("a riv-forge export recovers to a project that exports identical bytes", () => {
  const bytes = docToRiv(stickman).encode();
  const { doc, notes } = recoverDoc(bytes);
  assert.deepEqual(notes, []);
  assert.deepEqual(checkDoc(doc), []);
  assert.deepEqual(docToRiv(doc).encode(), bytes, "round trip is byte-identical");
});

test("recovered structure: names, tree, draw order, effect, easing, state machine", () => {
  const { doc } = recoverDoc(docToRiv(stickman).encode());
  assert.deepEqual(doc.objects.map((o) => o.name), stickman.objects.map((o) => o.name), "same objects in the same order");
  const parentName = (d: Doc, o: Doc["objects"][number]) => d.objects.find((p) => p.id === o.parent)?.name ?? null;
  assert.deepEqual(doc.objects.map((o) => parentName(doc, o)), stickman.objects.map((o) => parentName(stickman, o)), "same tree");
  assert.equal(doc.objects.find((o) => o.name === "road-dashes")?.stroke?.effect?.kind, "dash");
  const walk = doc.animations[0];
  assert.equal(walk.name, "walk");
  assert.equal(walk.tracks.length, stickman.animations[0].tracks.length);
  assert.ok(walk.tracks.some((t) => t.prop === "dashOffset"), "the dash offset track comes back");
  assert.equal(doc.machines[0].name, "main");
  assert.equal(doc.machines[0].layers[0].transitions[0].from, "entry");
  assert.ok(Math.abs(doc.objects.find((o) => o.name === "road")!.y - 372) < 1e-4);
});

test("files riv-forge did not write are refused", () => {
  assert.throws(() => recoverDoc(new TextEncoder().encode("not a riv file")), UnsupportedRiv);
  // A type riv-forge never writes (Bone = 40).
  const foreign = encodeRiv([{ type: Type.Backboard, props: [] }, { type: Type.Artboard, props: [["name", "a"]] }]);
  const withBone = new Uint8Array([...foreign, 40, 0]);
  assert.throws(() => recoverDoc(withBone), (e: Error) => e instanceof UnsupportedRiv && /riv-forge does not write/.test(e.message));
});
