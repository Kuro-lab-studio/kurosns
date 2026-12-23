const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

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
    assert.match(html, /data-kuro-push-permission="granted"[\s\S]*?display:none!important/);
    assert.doesNotMatch(html, /id="settings-push-status"/);
    assert.match(core, /controls\.hidden=true/);
    assert.match(core, /controls\.style\.display='none'/);
    assert.match(core, /settingsControls\.hidden=true/);
    assert.match(core, /settingsControls\.style\.display='none'/);
    assert.match(core, /if\(permission==='granted'\)\{\s*hideActions\(\);\s*return;/);
    assert.doesNotMatch(core, /通知登録を復旧|通知を再登録/);
    assert.doesNotMatch(core, /catch\(_\)\{keyMatches=false\}/);
    assert.doesNotMatch(core, /kuro-push-disable|settings-push-status|kuro-push-status/);
  });


  test(variant.name + " hides controls even when a VAPID key endpoint check would otherwise be needed", async () => {
    const core = fs.readFileSync(path.join(root, variant.core), "utf8");
    const start = core.indexOf("async function refreshKuroPushStatus(){");
    const marker = "\n}\n/* KURO SNS lazy feature: notifications.enableKuroPush */";
    const end = core.indexOf(marker, start);
    assert.ok(start >= 0 && end > start, "push status function must exist");
    const functionSource = core.slice(start, end + 2);
    const elements = {
      "#kuro-push-controls": { hidden: false, style: {}, disabled: false },
      "#kuro-push-enable": { hidden: false, style: {}, disabled: false, textContent: "" },
      "#settings-push-controls": { hidden: false, style: {}, disabled: false },
      "#settings-push-enable": { hidden: false, style: {}, disabled: false, textContent: "" }
    };
    function BrowserNotification() {}
    BrowserNotification.permission = "granted";
    const context = {
      $: selector => elements[selector],
      window: { Notification: BrowserNotification, PushManager: {} },
      navigator: {
        serviceWorker: {
          getRegistration: async () => ({
            pushManager: { getSubscription: async () => ({ endpoint: "https://push.example/sub", options: {} }) }
          })
        }
      },
      REMOTE: true,
      supabaseAuth: {},
      kuroPushPublicKey: async () => { throw new Error("temporary public-key outage"); },
      kuroPushSubscriptionUsesPublicKey: () => true,
      console: { warn() {} },
      document: { documentElement: { setAttribute() {}, removeAttribute() {} } }
    };
    vm.runInNewContext(functionSource + "\nglobalThis.__run = refreshKuroPushStatus;", context);
    await context.__run();
    assert.equal(elements["#kuro-push-controls"].hidden, true);
    assert.equal(elements["#settings-push-controls"].hidden, true);
    assert.equal(elements["#kuro-push-controls"].style.display, "none");
    assert.equal(elements["#settings-push-controls"].style.display, "none");
    assert.equal(elements["#kuro-push-controls"].style.display, "none");
    assert.equal(elements["#settings-push-controls"].style.display, "none");
  });

  test(variant.name + " hides the enable button whenever browser notification permission is granted", async () => {
    const core = fs.readFileSync(path.join(root, variant.core), "utf8");
    const start = core.indexOf("async function refreshKuroPushStatus(){");
    const end = core.indexOf("\n}\n/* KURO SNS lazy feature: notifications.enableKuroPush */", start);
    assert.ok(start >= 0 && end > start, "push status function must exist");
    const functionSource = core.slice(start, end + 2);
    const elements = {
      "#kuro-push-controls": { hidden: true, style: {}, disabled: false },
      "#kuro-push-enable": { hidden: true, style: {}, disabled: false, textContent: "" },
      "#settings-push-controls": { hidden: true, style: {}, disabled: false },
      "#settings-push-enable": { hidden: true, style: {}, disabled: false, textContent: "" }
    };
    function BrowserNotification() {}
    BrowserNotification.permission = "granted";
    const context = {
      $: selector => elements[selector],
      window: { Notification: BrowserNotification, PushManager: {} },
      navigator: { serviceWorker: { getRegistration: async () => null } },
      REMOTE: true,
      supabaseAuth: {},
      console: { warn() {} },
      document: { documentElement: { setAttribute() {}, removeAttribute() {} } }
    };
    vm.runInNewContext(functionSource + "\nglobalThis.__run = refreshKuroPushStatus;", context);
    await context.__run();
    assert.equal(elements["#kuro-push-controls"].hidden, true);
    assert.equal(elements["#settings-push-controls"].hidden, true);
    assert.equal(elements["#kuro-push-controls"].style.display, "none");
    assert.equal(elements["#settings-push-controls"].style.display, "none");
  });

  test(variant.name + " also hides controls when a push subscription already exists", async () => {
    const core = fs.readFileSync(path.join(root, variant.core), "utf8");
    const start = core.indexOf("async function refreshKuroPushStatus(){");
    const end = core.indexOf("\n}\n/* KURO SNS lazy feature: notifications.enableKuroPush */", start);
    assert.ok(start >= 0 && end > start, "push status function must exist");
    const functionSource = core.slice(start, end + 2);
    const elements = {
      "#kuro-push-controls": { hidden: true, style: {}, disabled: false },
      "#kuro-push-enable": { hidden: true, style: {}, disabled: false, textContent: "" },
      "#settings-push-controls": { hidden: true, style: {}, disabled: false },
      "#settings-push-enable": { hidden: true, style: {}, disabled: false, textContent: "" }
    };
    function BrowserNotification() {}
    BrowserNotification.permission = "granted";
    const context = {
      $: selector => elements[selector],
      window: { Notification: BrowserNotification, PushManager: {} },
      navigator: {
        serviceWorker: {
          getRegistration: async () => ({
            pushManager: { getSubscription: async () => ({ endpoint: "https://push.example/sub", options: {} }) }
          })
        }
      },
      REMOTE: true,
      supabaseAuth: {},
      kuroPushPublicKey: async () => "current-vapid-key",
      kuroPushSubscriptionUsesPublicKey: () => false,
      console: { warn() {} },
      document: { documentElement: { setAttribute() {}, removeAttribute() {} } }
    };
    vm.runInNewContext(functionSource + "\nglobalThis.__run = refreshKuroPushStatus;", context);
    await context.__run();
    assert.equal(elements["#kuro-push-controls"].hidden, true);
    assert.equal(elements["#settings-push-controls"].hidden, true);
    assert.equal(elements["#kuro-push-controls"].style.display, "none");
    assert.equal(elements["#settings-push-controls"].style.display, "none");
  });

  test(variant.name + " shows the permission controls while browser permission is not granted", async () => {
    const core = fs.readFileSync(path.join(root, variant.core), "utf8");
    const start = core.indexOf("async function refreshKuroPushStatus(){");
    const end = core.indexOf("\n}\n/* KURO SNS lazy feature: notifications.enableKuroPush */", start);
    assert.ok(start >= 0 && end > start, "push status function must exist");
    const functionSource = core.slice(start, end + 2);
    const elements = {
      "#kuro-push-controls": { hidden: true, style: {} },
      "#kuro-push-enable": { hidden: true, style: {}, disabled: false, textContent: "" },
      "#settings-push-controls": { hidden: true, style: {} },
      "#settings-push-enable": { hidden: true, style: {}, disabled: false, textContent: "" }
    };
    const rootAttributes = {};
    function BrowserNotification() {}
    BrowserNotification.permission = "default";
    const context = {
      $: selector => elements[selector],
      window: { Notification: BrowserNotification, PushManager: {} },
      navigator: { serviceWorker: {} },
      REMOTE: true,
      supabaseAuth: {},
      console: { warn() {} },
      document: { documentElement: {
        setAttribute(name, value) { rootAttributes[name] = value; },
        removeAttribute(name) { delete rootAttributes[name]; }
      } }
    };
    vm.runInNewContext(functionSource + "\nglobalThis.__run = refreshKuroPushStatus;", context);
    await context.__run();
    assert.equal(elements["#kuro-push-controls"].hidden, false);
    assert.equal(elements["#kuro-push-controls"].style.display, "flex");
    assert.equal(elements["#settings-push-controls"].hidden, false);
    assert.equal(elements["#settings-push-controls"].style.display, "flex");
    assert.equal(rootAttributes["data-kuro-push-permission"], undefined);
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
