/**
 * Integration: the official Rive web runtime (@rive-app/canvas from npm) loads
 * files written by riv-forge-lib, finds their animations and state machines,
 * and draws them. Runs in headless Chrome; skipped when no Chrome is installed
 * (set CHROME=/path/to/chrome to choose one).
 *
 * With RIV_NONE_RUNTIME=<dir> (a riv-runtime-kit SIGNATURE=none build, e.g. an
 * extracted release), it also checks that the unsigned road-dash script runs
 * there and does not run in the official runtime.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { docToRiv, type Doc } from "../src/doc.ts";

function findChrome(): string | undefined {
  for (const c of [process.env.CHROME, "google-chrome-stable", "google-chrome", "chromium", "chromium-browser"]) {
    if (!c) continue;
    try {
      return execFileSync("which", [c], { encoding: "utf8" }).trim() || undefined;
    } catch {
      /* not found */
    }
  }
  return undefined;
}

const chrome = findChrome();
const officialRt = fileURLToPath(new URL("../node_modules/@rive-app/canvas/", import.meta.url));
const noneRt = process.env.RIV_NONE_RUNTIME;
const page = readFileSync(new URL("./runtime.html", import.meta.url));
const types: Record<string, string> = { ".js": "text/javascript", ".wasm": "application/wasm", ".html": "text/html" };

async function load(bytes: Uint8Array, rt = officialRt): Promise<Record<string, unknown>> {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    try {
      if (path === "/" || path === "/index.html") return void res.writeHead(200, { "content-type": "text/html" }).end(page);
      if (path === "/file.riv") return void res.writeHead(200).end(bytes);
      if (path.startsWith("/rt/") && !path.includes("..")) {
        const file = join(rt, path.slice(4));
        return void res.writeHead(200, { "content-type": types[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
      }
    } catch {
      /* fall through */
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  const port = (server.address() as { port: number }).port;
  const profile = mkdtempSync(join(tmpdir(), "riv-forge-lib-chrome-"));
  try {
    // Async: the server above must keep answering while Chrome runs.
    const run = await new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
      const child = spawn(chrome!, [
        "--headless=new", "--disable-gpu", "--no-first-run", "--no-sandbox", `--user-data-dir=${profile}`,
        "--virtual-time-budget=15000", "--dump-dom", `http://127.0.0.1:${port}/`,
      ]);
      let stdout = "";
      let stderr = "";
      child.stdout.on("data", (d) => (stdout += d));
      child.stderr.on("data", (d) => (stderr += d));
      const timer = setTimeout(() => child.kill(), 90_000);
      child.on("error", reject);
      child.on("close", () => (clearTimeout(timer), resolve({ stdout, stderr })));
    });
    const m = /RESULT (\{.*?\})<\/pre>/.exec(run.stdout);
    assert.ok(m, `no result from Chrome:\n${run.stderr.slice(-500)}`);
    return JSON.parse(m[1].replace(/&quot;/g, '"').replace(/&amp;/g, "&"));
  } finally {
    server.close();
    rmSync(profile, { recursive: true, force: true });
  }
}

test("official runtime loads and plays the stick man", { skip: chrome ? false : "no Chrome found" }, async () => {
  const doc = JSON.parse(readFileSync(new URL("../examples/stickman.json", import.meta.url), "utf8")) as Doc;
  const r = await load(docToRiv(doc).encode());
  assert.equal(r.ok, true, String(r.error));
  assert.equal(r.artboard, "Stickman");
  assert.deepEqual(r.animations, ["walk"]);
  assert.deepEqual(r.machines, ["main"]);
  assert.deepEqual(r.playing, ["main"]);
  assert.ok((r.inked as number) > 500, `expected the figure to be drawn, got ${r.inked} dark pixels`);
  assert.equal(r.dashes, 0, "the official runtime must not run the unsigned dash script");
});

test(
  "a SIGNATURE=none runtime runs the unsigned road-dash script",
  { skip: !chrome ? "no Chrome found" : !noneRt ? "set RIV_NONE_RUNTIME to a riv-runtime-kit none build" : false },
  async () => {
    const doc = JSON.parse(readFileSync(new URL("../examples/stickman.json", import.meta.url), "utf8")) as Doc;
    const r = await load(docToRiv(doc).encode(), noneRt!.endsWith("/") ? noneRt! : noneRt + "/");
    assert.equal(r.ok, true, String(r.error));
    assert.deepEqual(r.playing, ["main"]);
    assert.ok((r.dashes as number) > 300, `expected road dashes drawn by the script, got ${r.dashes} pixels`);
  },
);
