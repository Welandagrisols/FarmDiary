import assert from "node:assert/strict";
import test from "node:test";
import { parseDecimalInput } from "../lib/numeric-input.ts";
import { createRequestSequence } from "../lib/request-sequence.ts";

test("decimal inputs accept plain dot and comma decimals only", () => {
  assert.equal(parseDecimalInput(" 12.5 "), 12.5);
  assert.equal(parseDecimalInput("1,25"), 1.25);
  assert.equal(parseDecimalInput("-0.5"), -0.5);
  assert.equal(parseDecimalInput(""), null);
  assert.equal(parseDecimalInput("2kg"), null);
  assert.equal(parseDecimalInput("Infinity"), null);
  assert.equal(parseDecimalInput("1e309"), null);
  assert.equal(parseDecimalInput("1,2.3"), null);
});

test("a newer screen load invalidates earlier pending responses", () => {
  const requests = createRequestSequence();
  const first = requests.next();
  const second = requests.next();

  assert.equal(requests.isCurrent(first), false);
  assert.equal(requests.isCurrent(second), true);
});
