import assert from "node:assert/strict";
import test from "node:test";
import { localDateISO } from "../lib/local-date.ts";

// The test runner is started with TZ=Africa/Nairobi (UTC+3) in package scripts / CI.
test("localDateISO uses the local calendar day, not the UTC day", () => {
  // 01:30 on 7 Dec in Nairobi is still 6 Dec in UTC.
  const lateNight = new Date("2026-12-06T22:30:00Z");
  if (process.env.TZ === "Africa/Nairobi") {
    assert.equal(lateNight.toISOString().split("T")[0], "2026-12-06");
    assert.equal(localDateISO(lateNight), "2026-12-07");
  } else {
    assert.match(localDateISO(lateNight), /^\d{4}-\d{2}-\d{2}$/);
  }
});

test("localDateISO pads month and day", () => {
  assert.equal(localDateISO(new Date(2026, 0, 5, 12)), "2026-01-05");
});
