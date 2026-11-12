import assert from "node:assert/strict";
import test from "node:test";
import { canGenerateCustomElements } from "./ai-access";

test("admins and allowlisted users retain access when global access is off", () => {
  assert.equal(canGenerateCustomElements(true, false, false), true);
  assert.equal(canGenerateCustomElements(false, true, false), true);
  assert.equal(canGenerateCustomElements(false, false, false), false);
});

test("global access allows non-allowlisted users without changing admin access", () => {
  assert.equal(canGenerateCustomElements(false, false, true), true);
  assert.equal(canGenerateCustomElements(true, false, true), true);
});
