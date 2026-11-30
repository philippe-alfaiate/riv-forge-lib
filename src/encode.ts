import { ByteWriter } from "./binary.ts";
import { FORMAT_MAJOR, FORMAT_MINOR, Field, Prop, type PropName } from "./schema.ts";

export type PropValue = number | string | boolean | Uint8Array;

/** One record in the flat object list: a type key and its properties, in order. */
export interface RivObject {
  type: number;
  props: [PropName, PropValue][];
}

function writeValue(w: ByteWriter, name: PropName, field: Field, value: PropValue): void {
  switch (field) {
    case Field.Uint:
      if (typeof value !== "number") throw new TypeError(`${name} needs a number`);
      w.varuint(value);
      break;
    case Field.Bool:
      w.byte(value ? 1 : 0);
      break;
    case Field.Double:
      if (typeof value !== "number" || !Number.isFinite(value)) throw new TypeError(`${name} needs a finite number, got ${value}`);
      w.float32(value);
      break;
    case Field.Color:
      if (typeof value !== "number") throw new TypeError(`${name} needs a 0xAARRGGBB number`);
      w.uint32(value);
      break;
    case Field.String:
      w.string(String(value));
      break;
    case Field.Bytes:
      if (!(value instanceof Uint8Array)) throw new TypeError(`${name} needs a Uint8Array`);
      w.varuint(value.length);
      w.bytes(value);
      break;
  }
}

/**
 * Encode a flat object list as a .riv file.
 *
 * Layout: "RIVE", major, minor, file id, a table of contents (every property
 * key used, then the 2-bit field type of each, four per uint32), then the
 * objects: type key, (property key, value)*, 0.
 */
export function encodeRiv(objects: RivObject[], fileId = 0): Uint8Array {
  const w = new ByteWriter();
  for (const c of "RIVE") w.byte(c.charCodeAt(0));
  w.varuint(FORMAT_MAJOR);
  w.varuint(FORMAT_MINOR);
  w.varuint(fileId);

  // Table of contents: lets a runtime skip properties it does not know.
  const used = new Map<number, Field>();
  for (const o of objects) for (const [name] of o.props) used.set(Prop[name][0], Prop[name][1]);
  const keys = [...used.keys()].sort((a, b) => a - b);
  for (const k of keys) w.varuint(k);
  w.varuint(0);
  let packed = 0;
  let bit = 0;
  for (const k of keys) {
    const f = used.get(k)!;
    const tocField = f === Field.Bool ? Field.Uint : f === Field.Bytes ? Field.String : f;
    packed |= tocField << bit;
    bit += 2;
    // The runtime reads a fresh uint32 every 4 fields (8 bits), not every 16.
    if (bit === 8) {
      w.uint32(packed);
      packed = 0;
      bit = 0;
    }
  }
  if (bit > 0) w.uint32(packed);

  for (const o of objects) {
    w.varuint(o.type);
    for (const [name, value] of o.props) {
      const [key, field] = Prop[name];
      w.varuint(key);
      writeValue(w, name, field, value);
    }
    w.varuint(0);
  }
  return w.result();
}
