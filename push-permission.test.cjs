const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const variants = [
  { name: "desktop", html: "index.html", feature: "assets/js/features/notifications.js", core: "assets/js/core.js" },
  { name: "mobile", html: "mobile/index.html", feature: "mobile/assets/js/features/notifications.js", core: "mobile/assets/js/core.js" }
];

for (const variant of variants) {
  test(variant.name + " only shows the permission button while push notifications are off", () => {
    const html = fs.readFileSync(path.join(root, variant.html), "utf8");
    const core = fs.readFileSync(path.join(root, variant.core), "utf8");
    assert.match(html, /id="kuro-push-controls"/);
    assert.match(html, /id="kuro-push-enable"[^>]*>通知を許可<\/button>/);
    assert.doesNotMatch(html, /id="kuro-push-status"|id="kuro-push-disable"|id="kuro-push-test"/);
    assert.match(html, /id="settings-push-controls"/);
    assert.match(html, /id="settings-push-enable"[^>]*>通知を許可<\/button>/);
    assert.doesNotMatch(html, /id="settings-push-status"/);
    assert.match(core, /controls\.hidden=isPushEnabled/);
    assert.match(core, /if\(settingsControls\)settingsControls\.hidden=isPushEnabled/);
    assert.match(core, /enable\.textContent='通知を許可'/);
    assert.doesNotMatch(core, /kuro-push-disable|settings-push-status|kuro-push-status/);
  });

  test(variant.name + " push permission is not requested again after it is granted", () => {
    const feature = fs.readFileSync(path.join(root, variant.feature), "utf8");
    assert.match(
      feature,
      /let permission=Notification\.permission;\s*if\(permission==='default'\)permission=await Notification\.requestPermission\(\);/
    );
    assert.match(feature, /async function waitForKuroPushServiceWorker\(registration\)/);
    assert.match(feature, /await waitForKuroPushServiceWorker\(registration\)/);
    assert.doesNotMatch(feature, /await navigator\.serviceWorker\.ready/);
    assert.doesNotMatch(feature, /export async function disableKuroPush/);
  });
}

test("community notification settings do not re-request a permission already granted by the browser", () => {
  for (const file of ["assets/js/features/community.js", "mobile/assets/js/features/community.js"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.match(source, /window\.Notification\.permission==='granted'\?'granted':await window\.Notification\.requestPermission\(\)/);
  }
});
