import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const files = ["assets/js/features/home.js", "mobile/assets/js/features/home.js"];

for (const file of files) {
  const src = fs.readFileSync(file, "utf8");
  test(`${file}: ストーリー作成エディタが画像として投稿する`, () => {
    assert.match(src, /export function openStoryComposer\(\)/);
    for (const needle of [
      "storycomposer", "renderStoryScene", "STORY_BG_PRESETS", "STORY_FILTERS", "STORY_FONTS", "STORY_STICKERS",
      "API.upload(file)", "API.createStory({text:'',img})", "toBlob(r,'image/jpeg'"
    ]) assert.ok(src.includes(needle), `${needle} がありません`);
  });
  test(`${file}: 2本指の拡大回転・お絵かき・写真移動のハンドラがある`, () => {
    for (const needle of ["pointerdown", "pointermove", "pointercancel", "gesture", "st.strokes", "drag.photo"])
      assert.ok(src.includes(needle), `${needle} がありません`);
  });
}

test("PCとモバイルのエディタ部分が同じ", () => {
  const cut = (f) => { const s = fs.readFileSync(f, "utf8"); const a = s.indexOf("/* ---------- ストーリー作成エディタ"); return s.slice(a, s.indexOf("export function openStoryGroup(uid)")); };
  assert.equal(cut(files[0]), cut(files[1]));
});

test("エディタ用CSSがあり、PCとモバイルで同一", () => {
  const pc = fs.readFileSync("assets/css/kuro-story-viewer.css", "utf8");
  const mo = fs.readFileSync("mobile/assets/css/kuro-story-viewer.css", "utf8");
  const strip = (css) => css.replace(/html\.dark[^{]*\{[^}]*\}\s*/g, '').trim();
  assert.equal(strip(pc), strip(mo));
  assert.match(pc, /\.sc-overlay\{[^}]*z-index:(\d+)/);
  assert.ok(Number(/\.sc-overlay\{[^}]*z-index:(\d+)/.exec(pc)[1]) > 10060, "ビューアより前面");
  for (const c of [".sc-canvas", ".sc-panel", ".sc-tab", ".sc-post"]) assert.ok(pc.includes(c));
});
