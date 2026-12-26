import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

const source = await readFile(new URL("./assets/js/features/feed-virtualizer.js", import.meta.url), "utf8");
const virtualizer = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

test("virtual feed window keeps rendered rows bounded and preserves spacer height", () => {
  const heights = Array.from({ length: 300 }, (_, index) => index % 4 === 0 ? 620 : 180);
  const result = virtualizer.calculateVirtualWindow(heights, 18000, 19000, { overscan: 800, maxItems: 24 });
  const renderedHeight = heights.slice(result.start, result.end).reduce((total, height) => total + height, 0);
  const indexAt = position => {
    let consumed = 0;
    for (let index = 0; index < heights.length; index++) {
      if (consumed + heights[index] > position) return index;
      consumed += heights[index];
    }
    return heights.length - 1;
  };

  assert.ok(result.end - result.start <= 24);
  assert.ok(result.start <= indexAt(18000));
  assert.ok(result.end > indexAt(19000));
  assert.equal(result.topHeight + renderedHeight + result.bottomHeight, result.totalHeight);
});

test("virtual feed window handles the end of a variable-height list", () => {
  const heights = [120, 800, 240, 420, 160];
  const result = virtualizer.calculateVirtualWindow(heights, 1500, 5000, { overscan: 300, maxItems: 3 });

  assert.equal(result.end, heights.length);
  assert.ok(result.end - result.start <= 3);
  assert.equal(result.topHeight + heights.slice(result.start, result.end).reduce((total, height) => total + height, 0) + result.bottomHeight, result.totalHeight);
});

test("virtual feed window returns an empty range for an empty feed", () => {
  assert.deepEqual(
    virtualizer.calculateVirtualWindow([], 0, 600),
    { start: 0, end: 0, topHeight: 0, bottomHeight: 0, totalHeight: 0 }
  );
});
