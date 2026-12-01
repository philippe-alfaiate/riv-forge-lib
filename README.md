# riv-forge-lib

[![tested with Rive](https://img.shields.io/github/package-json/dependency-version/philippe-alfaiate/riv-forge-lib/dev/@rive-app/canvas?label=tested%20with%20Rive)](https://www.npmjs.com/package/@rive-app/canvas)
[![riv-runtime-kit](https://img.shields.io/github/v/release/philippe-alfaiate/riv-runtime-kit?label=riv-runtime-kit)](https://github.com/philippe-alfaiate/riv-runtime-kit/releases)
[![ci](https://github.com/philippe-alfaiate/riv-forge-lib/actions/workflows/ci.yml/badge.svg)](https://github.com/philippe-alfaiate/riv-forge-lib/actions/workflows/ci.yml)

> **Not affiliated with, endorsed by, or supported by Rive.** This is an independent
> project. The format details come from Rive's open-source, MIT-licensed runtime code.
> "Rive" is a trademark of its owner, used here only to say which files the library
> writes.

Write Rive `.riv` animation files from TypeScript, without the Rive editor. The files
play in the official Rive runtimes; files that use the built-in scripted effects need a
runtime that accepts unsigned scripts, such as a
[riv-runtime-kit](https://github.com/philippe-alfaiate/riv-runtime-kit) `SIGNATURE=none`
build.

Used by [riv-forge](https://github.com/philippe-alfaiate/riv-forge), a free browser editor.

## Why

The Rive runtimes are open source, but the only way to make `.riv` files is Rive's own
editor. This library writes them directly: from code, from a build step, or from another
editor. Everything it writes is read by the official runtimes unchanged, and the tests
check that in headless Chrome.

## What it writes

| Feature | Details |
|---|---|
| Drawing | artboards with a background, groups (nodes), ellipses, rectangles, polylines and polygons, fills and strokes (color, thickness, cap, join) |
| Animation | keyframes on position, rotation, scale, opacity, size, stroke width and script inputs, with hold, linear or cubic-bezier easing (`cubic-bezier(x1, y1, x2, y2)` like CSS) |
| State machines | layers, animation states, entry/any transitions with blend time |
| Scripted effects | Luau path effects on strokes, stored unsigned; built in: **dashes** (`dashLength`, `gapLength`, animatable `offset`) |
| Project documents | a plain-JSON format (`src/doc.ts`) with validation, conversion and a frame evaluator for previews |
| Recovery | `recoverDoc(bytes)` rebuilds a project document from a `.riv` file riv-forge-lib wrote (when the JSON is lost) |

Not yet: curved paths, gradients, images, bones and meshes, text, state machine inputs
and conditions.

### Unsigned scripts

Official Rive runtimes only run scripts signed by Rive. The built-in effects are compiled
here and stored unsigned, so:

- in a runtime that accepts unsigned scripts (a riv-runtime-kit `SIGNATURE=none` build),
  the effect runs;
- in an official runtime the file still loads and plays, but a stroke using the effect
  draws nothing.

The stick man example shows both: its road's center dashes move under the walker in a
`none` runtime and are absent in the official one.

## Requirements

Node 24 or newer (it runs the TypeScript directly) and Yarn. Chrome or Chromium for the
integration tests (skipped without it).

## Quick start

Not on npm. Install from GitHub (the package builds on install):

```sh
yarn add riv-forge-lib@github:philippe-alfaiate/riv-forge-lib#v0.1.2
```

Recent Yarn versions only install git dependencies from approved repositories; add this
to your `.yarnrc.yml` first:

```yaml
approvedGitRepositories:
  - "https://github.com/philippe-alfaiate/riv-forge-lib.git"
```

```ts
import { RivFile } from "riv-forge-lib";

const file = new RivFile();
const ab = file.artboard({ name: "Demo", width: 400, height: 400, background: 0xfff4f1ea });
const dot = ab.ellipse(ab, { x: 200, y: 200, width: 60, height: 60, fill: { color: 0xff2b6cb0 } });

const ease = ab.cubic(0.45, 0, 0.55, 1);
const bounce = ab.animation("bounce", { duration: 60, loop: "loop" });
bounce.key(dot, "y", [
  { frame: 0, value: 200, ease },
  { frame: 30, value: 120, ease },
  { frame: 60, value: 200 },
]);

const layer = ab.stateMachine("main").layer("main");
layer.entry.to(layer.play(bounce));

const bytes: Uint8Array = file.encode(); // save as demo.riv
```

Conventions: rotation in degrees, clockwise (screen y points down); colors are
`0xAARRGGBB`; objects created later draw on top, like SVG. Give animations and state
machines different names: the web runtime looks both up by name.

## Using the result

### A scripted effect

```ts
import { RivFile, addEffectScript, effects } from "riv-forge-lib";

const file = new RivFile();
const dash = addEffectScript(file, "dash");                     // the compiled Luau script
const ab = file.artboard({ name: "Road", width: 400, height: 100 });
const fx = ab.scriptEffect(dash, { ...effects.dash.inputs, dashLength: 26, gapLength: 22 });
ab.polyline(ab, { points: [[0, 50], [400, 50]], stroke: { color: 0xffffffff, thickness: 5, effect: fx } });

const scroll = ab.animation("scroll", { duration: 60, loop: "loop" });
scroll.key(fx.input("offset"), "inputValue", [{ frame: 0, value: 0 }, { frame: 60, value: 96 }]);
```

### Recovering a project from its .riv

```ts
import { recoverDoc, UnsupportedRiv } from "riv-forge-lib";

try {
  const { doc, notes } = recoverDoc(bytes); // bytes of a .riv riv-forge-lib exported
} catch (e) {
  if (e instanceof UnsupportedRiv) console.log(`can't recover: ${e.message}`);
}
```

A `.riv` file keeps everything the runtime needs, so shapes, colors, effects, keyframes,
easing curves and state machines come back; object ids are rebuilt from names. Exporting
the recovered project gives the same bytes as the original file (tested). Files with
anything riv-forge-lib does not write are refused with `UnsupportedRiv`.

### Project documents

`docToRiv(doc)` converts a project document, `checkDoc(doc)` lists problems, and
`poseAt` / `cubicBezier` (`src/evaluate.ts`) compute animated values at any frame.
`examples/stickman.ts` builds the walking stick man on a road this way and writes
`examples/stickman.json` and `out/stickman.riv`. The walk has real double support
(each foot planted 36 of 60 frames), and the road's dash offset is computed from the
planted foot with forward kinematics, so that foot stays still on the road while the
dashes scroll at a steady walking pace.

## How it works

The format is read from the open-source runtime
([rive-app/rive-runtime](https://github.com/rive-app/rive-runtime), MIT):

- header: `RIVE`, major and minor version (varuint), file id, then a table of contents:
  every property key used, then the 2-bit field type of each, four per uint32;
- then a flat list of objects: type key, `(property key, value)*`, `0`. Values are
  varuints, float32, uint32 colors, length-prefixed strings or bytes;
- file-level assets (scripts) come first; objects refer to each other by artboard-local
  index (the artboard is 0): `parentId`, `objectId` of keyed objects, `interpolatorId`;
  scripts by asset index;
- a script is stored as `[flags = 0][Luau bytecode]`: flags 0 means unsigned;
- the runtime draws the first object in the file on top, so the builder writes the
  scene tree depth-first with later siblings first.

`src/schema.ts` holds the type and property keys used, checked against the runtime's
generated headers. `tools/rivdump.py <rive-runtime checkout> file.riv` decodes any
`.riv` file.

### Effects

`effects/*.luau` are the effect sources. `yarn effects` compiles them with
`luau-compile` from the Luau fork the runtime links (`luigi-rosso/luau`, branch
`rive_0_734_ice`) into `src/effects.generated.ts`, so users need no compiler; see the top
of `tools/compile-effects.mjs`.

## Tested

`yarn test` runs unit tests (byte format, table of contents, draw order, references,
documents, easing, script assets, byte-identical recovery round trip) and loads the stick man in headless Chrome:

| Runtime | Walk and state machine | Road dashes (unsigned script) |
|---|---|---|
| official `@rive-app/canvas` (npm) | plays | not drawn |
| riv-runtime-kit `SIGNATURE=none` (`RIV_NONE_RUNTIME=<dir>`) | plays | drawn |

CI downloads the latest riv-runtime-kit release for the second row.

## Roadmap

More of the .riv format. Each feature lands with a test that loads it in the official
runtime, then becomes available to the
[riv-forge editor](https://github.com/philippe-alfaiate/riv-forge#roadmap).

### Done

- [x] **File format**: header, table of contents, objects, references, draw order
- [x] **Artboards** with a background color (with opacity)
- [x] **Shapes**: groups, ellipses, rectangles, polylines and polygons
- [x] **Paint**: fills and strokes (color with opacity, thickness, cap, join)
- [x] **Animation**: keyframes on transform, opacity, size and stroke width, with hold,
      linear or cubic-bezier easing
- [x] **State machines**: layers, animation states, entry and any-state transitions
- [x] **Scripted effects**: unsigned Luau dash effect with animatable inputs
- [x] **Project documents**: JSON format, validation, conversion, frame evaluator
- [x] **Recovery**: rebuild a project from a riv-forge `.riv` (byte-identical round trip)
- [x] **Tests** in the official runtime and a riv-runtime-kit `SIGNATURE=none` runtime

### Next

- [ ] **Curved paths**: cubic vertices (mirrored, asymmetric, detached)
- [ ] **State machine inputs and conditions**: boolean, number and trigger inputs,
      transition conditions, exit time
- [ ] **Gradients**: linear and radial fills and strokes, animatable stops
- [ ] **SVG import**: SVG paths and groups to riv-forge objects (needs curved paths)
- [ ] **Images**: embedded image assets and image layers
- [ ] **Bones and skinning**: bones, weights, meshes
- [ ] **Clipping, masks, blend modes, feather**
- [ ] **Native trim path and dashes** (no script needed)
- [ ] **Listeners and events**: pointer interactions driving the state machine
- [ ] **Text**: text runs with embedded fonts
- [ ] **Constraints**: IK, distance, rotation, follow path
- [ ] **Nested and multiple artboards**
- [ ] **More scripted effects**, and signing scripts with your own key
      (riv-runtime-kit `SIGNATURE=custom`)

## Legal

- **No affiliation.** Not affiliated with, endorsed by, or supported by Rive.
- **License.** MIT (see `LICENSE`). The format knowledge comes from Rive's MIT-licensed
  runtime; no Rive code is included.
- **Trademark.** "Rive" is a trademark of its owner.
- **The `.riv` format.** A file format and a file extension are not copyrightable as
  such; writing files the MIT-licensed runtime reads is ordinary interoperability.
- This is not legal advice.

## Files

| Path | What |
|---|---|
| `src/binary.ts`, `src/encode.ts` | byte writer and `.riv` encoder |
| `src/schema.ts` | type and property keys used |
| `src/builder.ts` | `RivFile`, `Artboard`, animations, state machines, script assets and effects |
| `src/doc.ts`, `src/evaluate.ts` | project documents, validation, conversion, evaluation |
| `src/read.ts`, `src/recover.ts` | `.riv` reader and project recovery |
| `src/effects.ts`, `effects/*.luau`, `src/effects.generated.ts` | built-in scripted effects |
| `examples/stickman.ts` | the stick man on a road |
| `test/` | unit and headless-Chrome tests |
| `tools/rivdump.py`, `tools/compile-effects.mjs` | `.riv` decoder, effect compiler |
