import test from "node:test";
import assert from "node:assert/strict";
import { calculateMessageMenuPosition } from "./mobile/assets/js/features/message-menu-position.js";

test("clamps a wide menu away from the bottom-right screen edges", () => {
  const result = calculateMessageMenuPosition({
    x: 390, y: 820, width: 280, height: 420,
    viewportWidth: 402, viewportHeight: 874, margin: 8
  });
  assert.equal(result.left, 114);
  assert.equal(result.top, 446);
  assert.equal(result.maxHeight, 858);
});

test("keeps a menu opened near the top-left edge inside the safe margin", () => {
  const result = calculateMessageMenuPosition({
    x: -10, y: 0, width: 220, height: 300,
    viewportWidth: 360, viewportHeight: 780, margin: 8
  });
  assert.equal(result.left, 8);
  assert.equal(result.top, 8);
});

test("limits very tall menus to the available viewport height", () => {
  const result = calculateMessageMenuPosition({
    x: 180, y: 700, width: 260, height: 1200,
    viewportWidth: 390, viewportHeight: 640, margin: 8
  });
  assert.equal(result.maxHeight, 624);
  assert.equal(result.top, 8);
});

test("handles a narrow viewport and a menu wider than the available area", () => {
  const result = calculateMessageMenuPosition({
    x: 100, y: 200, width: 500, height: 500,
    viewportWidth: 200, viewportHeight: 180, margin: 8
  });
  assert.equal(result.maxWidth, 184);
  assert.equal(result.maxHeight, 164);
  assert.equal(result.left, 8);
  assert.equal(result.top, 8);
});

test("normalizes missing or invalid measurements without producing NaN", () => {
  const result = calculateMessageMenuPosition({
    x: Number.NaN, y: Number.POSITIVE_INFINITY,
    width: 0, height: -5,
    viewportWidth: 320, viewportHeight: 480
  });
  assert.ok(Number.isFinite(result.left));
  assert.ok(Number.isFinite(result.top));
  assert.ok(result.left >= 8 && result.left <= 312);
  assert.ok(result.top >= 8 && result.top <= 472);
});
