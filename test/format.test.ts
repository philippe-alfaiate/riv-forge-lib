import { test } from "node:test";
import assert from "node:assert/strict";
import { ByteWriter } from "../src/binary.ts";
import { encodeRiv } from "../src/encode.ts";
import { Field, Prop, Type } from "../src/schema.ts";
import { decode } from "./decode.ts";

test("varuint is little-endian base-128", () => {
  const w = new ByteWriter();
  for (const v of [0, 1, 127, 128, 300, 16384]) w.varuint(v);
  assert.deepEqual([...w.result()], [0, 1, 127, 0x80, 1, 0xac, 2, 0x80, 0x80, 1]);
  assert.throws(() => new ByteWriter().varuint(-1));
  assert.throws(() => new ByteWriter().varuint(1.5));
});

test("float32, uint32 and strings are little-endian / length-prefixed", () => {
  const w = new ByteWriter();
  w.float32(1);
  w.uint32(0xff336699);
  w.string("hé");
  assert.deepEqual([...w.result()], [0, 0, 0x80, 0x3f, 0x99, 0x66, 0x33, 0xff, 3, 0x68, 0xc3, 0xa9]);
});

test("header: RIVE, version 7.0, file id", () => {
  const b = encodeRiv([{ type: Type.Backboard, props: [] }]);
  assert.equal(String.fromCharCode(...b.subarray(0, 4)), "RIVE");
  const d = decode(b);
  assert.equal(d.major, 7);
  assert.equal(d.minor, 0);
  assert.equal(d.objects.length, 1);
  assert.equal(d.objects[0].type, Type.Backboard);
});

test("table of contents packs four 2-bit field types per uint32", () => {
  // Five properties of different fields force a second uint32.
  const b = encodeRiv([
    {
      type: Type.Artboard,
      props: [
        ["name", "a"],
        ["width", 10],
        ["height", 20],
        ["clip", true],
        ["defaultStateMachineId", 0],
      ],
    },
  ]);
  const d = decode(b);
  assert.equal(d.toc.size, 5);
  assert.equal(d.toc.get(Prop.name[0]), Field.String);
  assert.equal(d.toc.get(Prop.width[0]), Field.Double);
  assert.equal(d.toc.get(Prop.clip[0]), Field.Uint, "bools are listed as uint in the table");
  assert.equal(d.toc.get(Prop.defaultStateMachineId[0]), Field.Uint);
  assert.deepEqual(d.objects[0].props, { name: "a", width: 10, height: 20, clip: true, defaultStateMachineId: 0 });
});

test("encode rejects values of the wrong kind", () => {
  assert.throws(() => encodeRiv([{ type: Type.Node, props: [["x", Number.NaN]] }]));
  assert.throws(() => encodeRiv([{ type: Type.Node, props: [["parentId", "zero"]] }]));
});
