#!/usr/bin/env python3
"""Dump a .riv file using rive-runtime's generated headers as the schema.

usage: rivdump.py <rive-runtime dir> <file.riv> [--schema out.json]
"""
import json, re, struct, sys, pathlib

def load_schema(rt):
    gen = pathlib.Path(rt) / "include/rive/generated"
    types, props, keyname = {}, {}, {}
    for f in gen.rglob("*_base.hpp"):
        s = f.read_text()
        cm = re.search(r"class (\w+)Base\b", s)
        if not cm:
            continue
        cls = cm.group(1)
        tm = re.search(r"typeKey = (\d+);", s)
        if tm:
            types[int(tm.group(1))] = cls
        for pm in re.finditer(r"(\w+)PropertyKey = (\d+);", s):
            keyname[f"{cls}Base::{pm.group(1)}"] = int(pm.group(2))
            props.setdefault(int(pm.group(2)), f"{cls}.{pm.group(1)}")
    reg = (gen / "core_registry.hpp").read_text()
    body = reg[reg.index("static int propertyFieldId"):]
    field = {}
    pending = []
    for line in body.splitlines():
        m = re.match(r"\s*case (\w+Base::\w+)PropertyKey:", line)
        if m:
            pending.append(m.group(1))
            continue
        m = re.match(r"\s*return Core(\w+)Type::id;", line)
        if m:
            for p in pending:
                if p in keyname:
                    field[keyname[p]] = m.group(1)
            pending = []
        if re.match(r"\s*default:", line):
            break
    return types, props, field

class R:
    def __init__(s, b): s.b, s.i = b, 0
    def byte(s):
        v = s.b[s.i]; s.i += 1; return v
    def varuint(s):
        r = sh = 0
        while True:
            c = s.byte(); r |= (c & 0x7F) << sh; sh += 7
            if not c & 0x80: return r
    def u32(s):
        v = struct.unpack_from("<I", s.b, s.i)[0]; s.i += 4; return v
    def f32(s):
        v = struct.unpack_from("<f", s.b, s.i)[0]; s.i += 4; return v
    def bytes_(s):
        n = s.varuint(); v = s.b[s.i:s.i + n]; s.i += n; return v

def main():
    rt, path = sys.argv[1], sys.argv[2]
    types, props, field = load_schema(rt)
    if "--schema" in sys.argv:
        out = sys.argv[sys.argv.index("--schema") + 1]
        json.dump({"types": types, "props": props, "field": field}, open(out, "w"), indent=0)
    r = R(pathlib.Path(path).read_bytes())
    assert r.b[:4] == b"RIVE", "bad fingerprint"
    r.i = 4
    print("version", r.varuint(), r.varuint(), "fileId", r.varuint())
    keys = []
    while (k := r.varuint()) != 0:
        keys.append(k)
    toc, cur, bit = {}, 0, 8
    for k in keys:
        if bit == 8:
            cur, bit = r.u32(), 0
        toc[k] = ["Uint", "String", "Double", "Color"][(cur >> bit) & 3]; bit += 2
    print("toc", len(toc), "keys")
    idx = 0
    while r.i < len(r.b):
        t = r.varuint()
        fields = []
        while (k := r.varuint()) != 0:
            ft = field.get(k) or toc.get(k)
            if ft in ("Uint", "Id", "FractionalIndex"):
                v = r.varuint()
            elif ft == "Bool":
                v = bool(r.byte())
            elif ft == "Double":
                v = round(r.f32(), 4)
            elif ft == "Color":
                v = hex(r.u32())
            elif ft in ("String", "Bytes"):
                v = r.bytes_()
                try: v = repr(v.decode())
                except Exception: v = f"<{len(v)} bytes>"
            else:
                raise SystemExit(f"unknown field type for key {k} ({props.get(k)})")
            fields.append(f"{props.get(k, k)}={v}")
        print(f"{idx:4} {types.get(t, t)}[{t}] " + " ".join(fields))
        idx += 1

main()
