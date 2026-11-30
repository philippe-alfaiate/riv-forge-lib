/** Minimal .riv reader for tests: decodes the properties riv-forge-lib writes. */
import { Field, Prop, type PropName } from "../src/schema.ts";

export interface Decoded {
  major: number;
  minor: number;
  toc: Map<number, number>;
  objects: { type: number; props: Partial<Record<PropName, number | string | boolean>> }[];
}

const byKey = new Map<number, [PropName, Field]>(
  (Object.entries(Prop) as [PropName, readonly [number, Field]][]).map(([name, [key, field]]) => [key, [name, field]]),
);

export function decode(bytes: Uint8Array): Decoded {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 0;
  const varuint = () => {
    let r = 0;
    let mul = 1;
    for (;;) {
      const c = bytes[i++];
      r += (c & 0x7f) * mul;
      if (!(c & 0x80)) return r;
      mul *= 128;
    }
  };
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== "RIVE") throw new Error("not a .riv file");
  i = 4;
  const major = varuint();
  const minor = varuint();
  varuint(); // file id
  const keys: number[] = [];
  for (let k = varuint(); k !== 0; k = varuint()) keys.push(k);
  const toc = new Map<number, number>();
  let word = 0;
  let bit = 8;
  for (const k of keys) {
    if (bit === 8) {
      word = dv.getUint32(i, true);
      i += 4;
      bit = 0;
    }
    toc.set(k, (word >>> bit) & 3);
    bit += 2;
  }
  const objects: Decoded["objects"] = [];
  while (i < bytes.length) {
    const type = varuint();
    const props: Decoded["objects"][number]["props"] = {};
    for (let k = varuint(); k !== 0; k = varuint()) {
      const known = byKey.get(k);
      if (!known) throw new Error(`unknown property key ${k}`);
      const [name, field] = known;
      switch (field) {
        case Field.Uint:
          props[name] = varuint();
          break;
        case Field.Bool:
          props[name] = bytes[i++] === 1;
          break;
        case Field.Double:
          props[name] = dv.getFloat32(i, true);
          i += 4;
          break;
        case Field.Color:
          props[name] = dv.getUint32(i, true);
          i += 4;
          break;
        case Field.Bytes: {
          const n = varuint();
          (props as Record<string, unknown>)[name] = bytes.slice(i, i + n);
          i += n;
          break;
        }
        case Field.String: {
          const n = varuint();
          props[name] = new TextDecoder().decode(bytes.subarray(i, i + n));
          i += n;
          break;
        }
      }
    }
    objects.push({ type, props });
  }
  return { major, minor, toc, objects };
}
