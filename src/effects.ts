/**
 * Built-in scripted effects (Luau, compiled at development time).
 *
 * They are unsigned scripts: they run in runtimes that accept unsigned scripts
 * (for example a riv-runtime-kit SIGNATURE=none build). Official Rive runtimes
 * refuse them, and a stroke using one then draws nothing.
 */
import type { RivFile, ScriptAsset } from "./builder.ts";
import { effectBytecode } from "./effects.generated.ts";

export interface BuiltinEffect {
  /** name stored in the file */
  name: string;
  /** script inputs and their default values */
  inputs: Record<string, number>;
  bytecode(): Uint8Array;
}

function decode(base64: string): Uint8Array {
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

export const effects = {
  /** Dashed stroke: dashLength, gapLength, offset (animate offset to make dashes travel). */
  dash: {
    name: "riv-forge dash",
    inputs: { dashLength: 20, gapLength: 20, offset: 0 },
    bytecode: () => decode(effectBytecode.dash),
  },
} satisfies Record<string, BuiltinEffect>;

export type EffectKind = keyof typeof effects;

/** Add a built-in effect's script to a file (once per file). */
export function addEffectScript(file: RivFile, kind: EffectKind): ScriptAsset {
  const e = effects[kind];
  return file.script(e.name, e.bytecode());
}
