/** Read the .riv objects riv-forge-lib writes (the subset in schema.ts). */
import { Field, Prop, Type, type PropName } from "./schema.ts";

export type ReadValue = number | string | boolean | Uint8Array;

export interface ReadObject {
  type: number;
  props: Partial<Record<PropName, ReadValue>>;
}

export interface ReadFile {
  major: number;
  minor: number;
  objects: ReadObject[];
}

/** Raised when a file holds something riv-forge-lib does not write. */
export class UnsupportedRiv extends Error {}

const byKey = new Map<number, [PropName, Field]>(
  (Object.entries(Prop) as [PropName, readonly [number, Field]][]).map(([name, [key, field]]) => [key, [name, field]]),
);
const knownTypes = new Set<number>(Object.values(Type));
const typeName = new Map<number, string>(Object.entries(Type).map(([n, k]) => [k, n]));

export function typeNameOf(type: number): string {
  return typeName.get(type) ?? `type ${type}`;
}

/** Decode a .riv file. Throws UnsupportedRiv for objects or properties outside schema.ts. */
export function readRiv(bytes: Uint8Array): ReadFile {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let i = 0;
  const need = (n: number) => {
    if (i + n > bytes.length) throw new UnsupportedRiv("the file is truncated");
  };
  const varuint = () => {
    let r = 0;
    let mul = 1;
    for (;;) {
      need(1);
      const c = bytes[i++];
      r += (c & 0x7f) * mul;
      if (!(c & 0x80)) return r;
      mul *= 128;
    }
  };
  if (bytes.length < 4 || String.fromCharCode(...bytes.subarray(0, 4)) !== "RIVE") throw new UnsupportedRiv("not a .riv file");
  i = 4;
  const major = varuint();
  const minor = varuint();
  if (major !== 7) throw new UnsupportedRiv(`unsupported .riv version ${major}.${minor}`);
  varuint(); // file id
  const keys: number[] = [];
  for (let k = varuint(); k !== 0; k = varuint()) keys.push(k);
  i += Math.ceil(keys.length / 4) * 4; // the table of contents' field types (known from schema.ts)

  const objects: ReadObject[] = [];
  while (i < bytes.length) {
    const type = varuint();
    if (!knownTypes.has(type)) throw new UnsupportedRiv(`it contains ${typeNameOf(type)}, which riv-forge does not write`);
    const props: ReadObject["props"] = {};
    for (let k = varuint(); k !== 0; k = varuint()) {
      const known = byKey.get(k);
      if (!known) throw new UnsupportedRiv(`it contains property ${k}, which riv-forge does not write`);
      const [name, field] = known;
      switch (field) {
        case Field.Uint:
          props[name] = varuint();
          break;
        case Field.Bool:
          need(1);
          props[name] = bytes[i++] === 1;
          break;
        case Field.Double:
          need(4);
          props[name] = dv.getFloat32(i, true);
          i += 4;
          break;
        case Field.Color:
          need(4);
          props[name] = dv.getUint32(i, true);
          i += 4;
          break;
        case Field.Bytes: {
          const n = varuint();
          need(n);
          props[name] = bytes.slice(i, i + n);
          i += n;
          break;
        }
        case Field.String: {
          const n = varuint();
          need(n);
          props[name] = new TextDecoder().decode(bytes.subarray(i, i + n));
          i += n;
          break;
        }
      }
    }
    objects.push({ type, props });
  }
  return { major, minor, objects };
}
