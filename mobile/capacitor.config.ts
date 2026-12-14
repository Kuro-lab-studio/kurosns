import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "cc.cd.kurosns",
  appName: "KURO SNS",
  webDir: "www",
  // The first APK uses the independently deployed mobile web app as its origin.
  // This keeps authentication and API calls same-origin while the native shell is tested.
  server: {
    url: "https://kurosns.cc.cd/mobile/",
    cleartext: false,
    allowNavigation: ["kurosns.cc.cd", "kuro2.cc.cd"]
  },
  android: {
    allowMixedContent: false
  }
};

export default config;
