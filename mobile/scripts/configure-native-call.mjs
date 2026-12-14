import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
async function patch(path, transform) {
  try {
    const before = await readFile(path, "utf8");
    const after = transform(before);
    if (after !== before) await writeFile(path, after);
    console.log("Configured", path);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

await patch(resolve(root, "android/app/src/main/AndroidManifest.xml"), xml => {
  const permissions = [
    "android.permission.FOREGROUND_SERVICE",
    "android.permission.FOREGROUND_SERVICE_MICROPHONE",
    "android.permission.RECORD_AUDIO",
    "android.permission.POST_NOTIFICATIONS"
  ];
  for (const permission of permissions) {
    if (!xml.includes('name="' + permission + '"')) {
      xml = xml.replace("<manifest", '<manifest');
      const at = xml.indexOf(">", xml.indexOf("<manifest"));
      xml = xml.slice(0, at + 1) + "\n    <uses-permission android:name=\"" + permission + "\" />" + xml.slice(at + 1);
    }
  }
  return xml;
});

await patch(resolve(root, "ios/App/App/Info.plist"), plist => {
  const addString = (key, value) => {
    if (plist.includes("<key>" + key + "</key>")) return;
    return "<key>" + key + "</key>\n    <string>" + value + "</string>\n";
  };
  let additions = "";
  additions += addString("NSMicrophoneUsageDescription", "KURO SNSの音声通話でマイクを使用します。") || "";
  additions += addString("NSCameraUsageDescription", "KURO SNSのビデオ通話でカメラを使用します。") || "";
  if (!plist.includes("<key>UIBackgroundModes</key>")) {
    additions += "<key>UIBackgroundModes</key>\n    <array>\n        <string>audio</string>\n    </array>\n";
  } else if (!/<key>UIBackgroundModes<\/key>\s*<array>[\s\S]*?<string>audio<\/string>/.test(plist)) {
    plist = plist.replace(/(<key>UIBackgroundModes<\/key>\s*<array>)/, "$1\n        <string>audio</string>");
  }
  if (additions) plist = plist.replace("</dict>", additions + "</dict>");
  return plist;
});
