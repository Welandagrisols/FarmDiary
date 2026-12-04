import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const roots = [
  fileURLToPath(new URL("../app", import.meta.url)),
  fileURLToPath(new URL("../components", import.meta.url)),
];

async function sourceFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const nested = await Promise.all(entries.map(async (entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(path) : /\.(tsx|ts)$/.test(entry.name) ? [path] : [];
  }));
  return nested.flat();
}

test("Farm Diary screens and components keep text at least 12 dp", async () => {
  const files = (await Promise.all(roots.map(sourceFiles))).flat();
  const violations = [];

  for (const path of files) {
    const source = await readFile(path, "utf8");
    for (const match of source.matchAll(/fontSize\s*:\s*(\d+(?:\.\d+)?)/g)) {
      if (Number(match[1]) < 12) {
        violations.push(`${path}:${source.slice(0, match.index).split("\n").length}:${match[1]}`);
      }
    }
  }

  assert.deepEqual(violations, []);
});
