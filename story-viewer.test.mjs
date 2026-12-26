import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

for (const [label, root, href] of [['desktop', '', '/assets/css/'], ['mobile', 'mobile/', './assets/css/']]) {
  test(`${label} story viewer loads the Instagram-style stylesheet above the bottom nav`, () => {
    const html = readFileSync(`${root}index.html`, 'utf8');
    const loader = readFileSync(`${root}assets/js/kuro-sns-feature-loader.js`, 'utf8');
    assert.ok(html.includes(`${href}kuro-story-viewer.css?v=`) || /kuro-story-viewer\.css\?v=/.test(loader), 'the story viewer stylesheet must be linked (index.html or the lazy loader)');
    const css = readFileSync(`${root}assets/css/kuro-story-viewer.css`, 'utf8');
    const z = Number(/\.story-modal\{z-index:(\d+)/.exec(css)?.[1]);
    assert.ok(z > 190, 'story viewer must sit above the mobile bottom nav (180) and the compose button (190)');
    for (const id of ['storyprev', 'storynext', 'storydelete', 'storyreplytext', 'storyreplysend', 'storyreactions']) {
      assert.ok(html.includes(`id="${id}"`), `${id} must still exist in the markup`);
    }
  });
}
test('desktop and mobile story stylesheets are identical', () => {
  // PC だけ html.dark 用の色（CSS変数）が追加されている。モバイルは全体反転のため別扱い。
  const strip = (css) => css.replace(/html\.dark[^{]*\{[^}]*\}\s*/g, '').trim();
  assert.equal(strip(readFileSync('assets/css/kuro-story-viewer.css', 'utf8')), strip(readFileSync('mobile/assets/css/kuro-story-viewer.css', 'utf8')));
});
