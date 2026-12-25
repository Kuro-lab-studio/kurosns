import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

for (const [label, root, href] of [['desktop', '', '/assets/css/'], ['mobile', 'mobile/', './assets/css/']]) {
  test(`${label} story viewer loads the Instagram-style stylesheet above the bottom nav`, () => {
    const html = readFileSync(`${root}index.html`, 'utf8');
    assert.ok(html.includes(`${href}kuro-story-viewer.css?v=20261225-storyinsta1`), 'index.html must link the story viewer stylesheet');
    const css = readFileSync(`${root}assets/css/kuro-story-viewer.css`, 'utf8');
    const z = Number(/\.story-modal\{z-index:(\d+)/.exec(css)?.[1]);
    assert.ok(z > 190, 'story viewer must sit above the mobile bottom nav (180) and the compose button (190)');
    for (const id of ['storyprev', 'storynext', 'storydelete', 'storyreplytext', 'storyreplysend', 'storyreactions']) {
      assert.ok(html.includes(`id="${id}"`), `${id} must still exist in the markup`);
    }
  });
}
test('desktop and mobile story stylesheets are identical', () => {
  assert.equal(readFileSync('assets/css/kuro-story-viewer.css', 'utf8'), readFileSync('mobile/assets/css/kuro-story-viewer.css', 'utf8'));
});
