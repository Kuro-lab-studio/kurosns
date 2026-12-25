import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

for (const root of ['assets/js/features', 'mobile/assets/js/features']) {
  const src = readFileSync(`${root}/home.js`, 'utf8');
  const start = src.indexOf('let storySwipeReady=false;');
  const end = src.indexOf('function setupStorySwipe()');
  assert.ok(start > 0 && end > start, `${root}: swipe helpers must exist`);
  const helpers = src.slice(start, end).replace('export function', 'function');

  const make = (list, mineId, uid) => {
    const calls = {render: 0, close: 0};
    const ctx = {
      Date, Number, String, Math, Map,
      ME: {id: mineId},
      storyList: list,
      storyGroup: list.filter(s => String(s.uid) === String(uid)).sort((a, b) => a.ts - b.ts),
      storyIndex: 0,
      storyExpiresAt: () => Date.now() + 1e6,
      purgeExpiredStories() {},
      renderStoryViewer() { calls.render++; },
      closeStoryViewer() { calls.close++; },
    };
    vm.createContext(ctx);
    vm.runInContext(helpers + ';this.storySwipe=storySwipe;', ctx);
    return {ctx, calls};
  };
  const stories = [
    {id: 1, uid: 'me', ts: 10}, {id: 2, uid: 'a', ts: 30}, {id: 3, uid: 'a', ts: 40}, {id: 4, uid: 'b', ts: 20},
  ];

  test(`${root}: swipe up/down moves inside a person's stories, then to the next/previous person`, () => {
    const {ctx, calls} = make(stories, 'me', 'a');
    ctx.storySwipe('up');                       // a#1 -> a#2
    assert.equal(ctx.storyIndex, 1);
    ctx.storySwipe('up');                       // a is last story -> next person: b
    assert.equal(ctx.storyGroup[0].uid, 'b');
    assert.equal(ctx.storyIndex, 0);
    ctx.storySwipe('up');                       // b is the last person -> close
    assert.equal(calls.close, 1);
    ctx.storySwipe('down');                     // back to a, at a's last story
    assert.equal(ctx.storyGroup[0].uid, 'a');
    assert.equal(ctx.storyIndex, ctx.storyGroup.length - 1);
    ctx.storySwipe('down');                     // a#2 -> a#1
    assert.equal(ctx.storyIndex, 0);
  });

  test(`${root}: own stories come first, and swipe down on the very first story does nothing`, () => {
    const {ctx, calls} = make(stories, 'me', 'me');
    const before = calls.render;
    ctx.storySwipe('down');
    assert.equal(calls.render, before);
    assert.equal(calls.close, 0);
    ctx.storySwipe('up');                       // me -> a (newest of the others first)
    assert.equal(ctx.storyGroup[0].uid, 'a');
  });
}

test('story viewer ignores swipes that start on inputs and buttons, and blocks page scrolling while swiping', () => {
  const css = readFileSync('assets/css/kuro-story-viewer.css', 'utf8');
  assert.match(css, /touch-action:none/);
  for (const root of ['assets/js/features', 'mobile/assets/js/features']) {
    const src = readFileSync(`${root}/home.js`, 'utf8');
    assert.match(src, /setupStorySwipe\(\);\s*\n\s*\$\('#storyviewer'\)\.hidden=false/);
    assert.match(src, /closest\('input,textarea,\.story-reaction/);
  }
});

for (const root of ['assets/js/features', 'mobile/assets/js/features']) {
  test(`${root}: story viewer shows the poster avatar, auto-advances with the progress bar and can be held to pause`, () => {
    const src = readFileSync(`${root}/home.js`, 'utf8');
    assert.match(src, /headAv\.replaceChildren\(av\(s\.name,34,s\.avatar\)\)/, 'header avatar');
    assert.match(src, /storyDurationMs\(x\)/, 'progress bar duration');
    assert.match(src, /'#storyprogress'\)\.addEventListener\('animationend'/, 'auto-advance when the bar fills');
    assert.match(src, /classList\.toggle\('story-paused',on\)/, 'hold to pause');
  });
  test(`${root}: home story row collapses while scrolling down and comes back while scrolling up`, () => {
    const src = readFileSync(`${root}/home.js`, 'utf8');
    assert.match(src, /function setupStoriesAutoHide\(\)/);
    assert.match(src, /export function renderStories\(\)\{\s*setupStoriesAutoHide\(\);/);
    assert.match(src, /classList\.toggle\('stories-collapsed',collapse\)/);
  });
}

test('story stylesheet animates the progress bar, pauses it, and collapses the home story row', () => {
  const css = readFileSync('assets/css/kuro-story-viewer.css', 'utf8');
  assert.match(css, /@keyframes kuroStoryFill/);
  assert.match(css, /story-paused[^{]*i\.current::after[^{]*\{animation-play-state:paused\}/s);
  assert.match(css, /stories-collapsed\{/);
  assert.match(css, /prefers-reduced-motion:reduce/);
});
