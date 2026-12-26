import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const roots = [
  { name: "PC", html: "index.html", js: "assets/js/features/settings.js", motion: "assets/js/features/motion-settings-sync.js", core: "assets/js/core.js" },
  { name: "mobile", html: "mobile/index.html", js: "mobile/assets/js/features/settings.js", motion: "mobile/assets/js/features/motion-settings-sync.js", core: "mobile/assets/js/core.js" },
];
const read = (p) => fs.readFileSync(p, "utf8");

for (const r of roots) {
  test(`${r.name}: 設定画面の既存ID・検索用属性が残っている`, () => {
    const html = read(r.html);
    for (const id of ["settings-search", "settings-content", "settings-notifications", "settings-push-controls", "settings-push-enable", "settings-theme", "settings-density", "settings-blocked", "settings-profile", "settings-logout", "settings-no-results"]) {
      assert.ok(html.includes(`id="${id}"`), `${id} がある`);
    }
    assert.equal((html.match(/data-settings-group/g) || []).length >= 3, true);
    assert.equal((html.match(/data-settings-entry=/g) || []).length >= 7, true);
  });

  test(`${r.name}: 設定で使うアイコンが定義されている`, () => {
    const html = read(r.html);
    const section = html.slice(html.indexOf('id="view-settings"'), html.indexOf('id="settings-no-results"'));
    const used = [...section.matchAll(/<use href="#([\w-]+)"/g)].map((m) => m[1]);
    assert.ok(used.length >= 6);
    for (const icon of new Set(used)) assert.ok(html.includes(`<symbol id="${icon}"`), `${icon} のsymbolがある`);
  });

  test(`${r.name}: アニメーション設定が生成され、初期表示前の保存設定も適用する`, () => {
    const html = read(r.html);
    const js = read(r.js);
    const motion = read(r.motion);
    assert.ok(html.includes("kuro-motion-preference-bootstrap"));
    assert.ok(js.includes("setupKuroMotionSettings();"));
    assert.ok(motion.includes("kuro-sns-motion-settings-v1"));
    assert.ok(motion.includes("applyKuroMotionSettings(kuroMotionSettings)"));
    for (const key of ["allOff", "transitionsOff", "hoverOff", "loadingOff", "decorationsOff", "autoplayOff"]) {
      assert.ok(motion.includes(key), ` ${key} を制御する`);
    }
  });

  test(`${r.name}: ログイン直後にアカウント設定を同期し、動画監視は自動再生オフ時だけ動かす`, () => {
    const html = read(r.html);
    const motion = read(r.motion);
    const core = read(r.core);
    assert.ok(core.includes("import('./features/motion-settings-sync.js"));
    assert.ok(core.includes("module.syncKuroMotionSettingsForAccount()"));
    assert.ok(motion.includes("export function syncKuroMotionSettingsForAccount()"));
    assert.ok(motion.includes("const stopAutoplay=settings.autoplayOff"));
    assert.ok(motion.includes("kuro-sns-motion-account-v1"));
    assert.ok(!motion.includes("settings.allOff||settings.autoplayOff"));
    const bootstrap = html.slice(html.indexOf("kuro-motion-preference-bootstrap"), html.indexOf("</script>"));
    assert.ok(bootstrap.includes("if(prefs.autoplayOff===true)"));
    assert.ok(!bootstrap.includes("prefs.allOff===true"));
    assert.ok(bootstrap.includes("video[autoplay]"));
    assert.ok(!html.includes("christmas-special/christmas-special.js"));
    assert.ok(!html.includes("/christmas.css"));
  });

  test(`${r.name}: アカウントカードと項目リストを組み立て、検索と連動する`, () => {
    const js = read(r.js);
    assert.match(js, /function setupSettingsLayout\(/);
    assert.match(js, /function syncSettingsNav\(/);
    assert.match(js, /setupSettingsLayout\(\);/);
    assert.match(js, /hidden=shown!==0;syncSettingsNav\(\)/);
    assert.match(js, /settings-account/);
  });

  test(`${r.name}: 色は var() かライト値だけで、古い2列レイアウトが残っていない`, () => {
    const html = read(r.html);
    assert.ok(!html.includes(".settings-scroll{display:grid;grid-template-columns:repeat(2"));
    assert.ok(html.includes(".settings-view .settings-choice[aria-pressed=\"true\"]"));
    assert.ok(!/html\.dark[^{]*\.settings-/.test(html.split(".settings-view{")[1].split("@media(max-width:680px)")[0]));
  });
}

test("PCだけ900px以上で2ペイン、スマホ版は項目リストを出さない", () => {
  assert.ok(read("index.html").includes("@media(min-width:900px){\n.settings-view{display:grid;grid-template-columns:340px"));
  assert.ok(!read("mobile/index.html").includes("grid-template-columns:340px"));
  assert.ok(read("mobile/index.html").includes(".settings-nav{display:none}"));
});
