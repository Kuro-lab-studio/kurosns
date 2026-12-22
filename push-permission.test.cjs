const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const variants = [
  { name: "desktop", feature: "assets/js/features/notifications.js", core: "assets/js/core.js" },
  { name: "mobile", feature: "mobile/assets/js/features/notifications.js", core: "mobile/assets/js/core.js" }
];

for (const variant of variants) {
  test(variant.name + " push permission is not requested again after it is granted", () => {
    const feature = fs.readFileSync(path.join(root, variant.feature), "utf8");
    assert.match(
      feature,
      /let permission=Notification\.permission;\s*if\(permission==='default'\)permission=await Notification\.requestPermission\(\);/
    );
    assert.match(feature, /async function waitForKuroPushServiceWorker\(registration\)/);
    assert.match(feature, /await waitForKuroPushServiceWorker\(registration\)/);
    assert.doesNotMatch(feature, /await navigator\.serviceWorker\.ready/);
  });

  test(variant.name + " status checks only the root push worker and preserves granted permission state", () => {
    const core = fs.readFileSync(path.join(root, variant.core), "utf8");
    const start = core.indexOf("async function refreshKuroPushStatus(){");
    const end = core.indexOf("\n}\n/* KURO SNS lazy feature: notifications.enableKuroPush */", start);
    assert.ok(start >= 0 && end > start, "push status function must exist");
    const status = core.slice(start, end);
    assert.match(status, /navigator\.serviceWorker\.getRegistration\('\/'\)/);
    assert.doesNotMatch(status, /navigator\.serviceWorker\.register\('\/sw\.js'/);
    assert.match(status, /registration&&registration\.pushManager\s*\?\s*await registration\.pushManager\.getSubscription\(\)/);
    assert.doesNotMatch(status, /registration\.active\s*&&\s*registration\.pushManager/);
    assert.match(status, /permission==='granted'/);
    assert.match(status, /通知登録を復旧/);
  });
}

test("community notification settings do not re-request a permission already granted by the browser", () => {
  for (const file of ["assets/js/features/community.js", "mobile/assets/js/features/community.js"]) {
    const source = fs.readFileSync(path.join(root, file), "utf8");
    assert.match(source, /window\.Notification\.permission==='granted'\?'granted':await window\.Notification\.requestPermission\(\)/);
  }
});
