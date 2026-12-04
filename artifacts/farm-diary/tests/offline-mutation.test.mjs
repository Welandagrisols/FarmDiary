import assert from "node:assert/strict";
import test from "node:test";
import { enqueueOfflineWrite } from "../lib/offline-mutations.ts";

test("a queued offline write stays successful when only the local cache update fails", async () => {
  let wasQueued = false;
  const warn = console.warn;
  console.warn = () => {};

  try {
    await enqueueOfflineWrite(
      async () => { wasQueued = true; },
      async () => { throw new Error("cache storage unavailable"); },
    );
  } finally {
    console.warn = warn;
  }

  assert.equal(wasQueued, true);
});

test("a failed queue write is still reported to the caller", async () => {
  await assert.rejects(
    enqueueOfflineWrite(
      async () => { throw new Error("queue storage unavailable"); },
      async () => {},
    ),
    /queue storage unavailable/,
  );
});
