import assert from "node:assert/strict";
import test from "node:test";
import { sessionWithOfflineFallback } from "../lib/offline-session.ts";

const saved = JSON.stringify({ user: { id: "u1" } });
const failed = (message) => async () => ({ data: { session: null }, error: new Error(message) });

test("saved login is used only when the internet is the problem", async () => {
  const offline = await sessionWithOfflineFallback(failed("Network request failed"), async () => saved);
  assert.equal(offline.data.session.user.id, "u1");
  const slow = await sessionWithOfflineFallback(() => new Promise(() => {}), async () => saved, 10);
  assert.equal(slow.data.session.user.id, "u1");
  const rejected = await sessionWithOfflineFallback(failed("Invalid Refresh Token"), async () => saved);
  assert.equal(rejected.data.session, null);
});
