import assert from "node:assert/strict";
import test from "node:test";
import {
  clampOutputHeight,
  defaultOutputHeight,
  effectiveElementScale,
  outputHeightAfterDrag,
  outputHeightAfterKey,
  outputSplitStorageKey,
  parseStoredOutputHeight,
} from "./code-split";

test("output split clamps both areas and defaults to the prior visual proportion", () => {
  assert.equal(defaultOutputHeight(500), 160);
  assert.equal(clampOutputHeight(12, 400), 80);
  assert.equal(clampOutputHeight(500, 400), 280);
});

test("drag math converts screen movement through the rendered effective scale", () => {
  assert.equal(effectiveElementScale(600, 300), 2);
  assert.equal(outputHeightAfterDrag(160, 80, 2, 500), 120);
  assert.equal(outputHeightAfterDrag(160, -80, 0.5, 500), 320);
});

test("keyboard resizing supports fine, coarse, and endpoint changes", () => {
  assert.equal(outputHeightAfterKey(160, "ArrowUp", false, 500), 168);
  assert.equal(outputHeightAfterKey(160, "ArrowDown", true, 500), 128);
  assert.equal(outputHeightAfterKey(160, "Home", false, 500), 380);
  assert.equal(outputHeightAfterKey(160, "End", false, 500), 80);
  assert.equal(outputHeightAfterKey(160, "Enter", false, 500), null);
});

test("stored split parsing is finite, bounded, and keyed per element", () => {
  assert.equal(parseStoredOutputHeight("208"), 208);
  assert.equal(parseStoredOutputHeight("Infinity"), null);
  assert.equal(parseStoredOutputHeight("bad"), null);
  assert.equal(outputSplitStorageKey("code-1"), "comata.codeSplit.code-1");
});
