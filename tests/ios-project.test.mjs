import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const IOS_APP = join(ROOT, "ios", "App", "App");

function hash(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

test("iOS metadata stays portrait-first and privacy compliant", () => {
  const info = readFileSync(join(IOS_APP, "Info.plist"), "utf8");
  assert.match(info, /<string>梦溯<\/string>/);
  assert.match(info, /<string>zh-Hans<\/string>/);
  assert.match(info, /<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/);
  assert.equal(info.includes("UIInterfaceOrientationLandscapeLeft"), false);
  assert.equal(info.includes("UIInterfaceOrientationLandscapeRight"), false);

  const privacy = readFileSync(join(IOS_APP, "PrivacyInfo.xcprivacy"), "utf8");
  assert.match(privacy, /<key>NSPrivacyTracking<\/key>\s*<false\/>/);
  assert.match(privacy, /NSPrivacyCollectedDataTypeOtherUserContent/);
  assert.match(privacy, /NSPrivacyCollectedDataTypePurposeAppFunctionality/);

  const project = readFileSync(
    join(ROOT, "ios", "App", "App.xcodeproj", "project.pbxproj"),
    "utf8"
  );
  assert.match(project, /PrivacyInfo\.xcprivacy in Resources/);
  assert.match(project, /PRODUCT_BUNDLE_IDENTIFIER = com\.zhaobowzhs\.mengsu;/);
  assert.match(project, /IPHONEOS_DEPLOYMENT_TARGET = 15\.0;/);
});

test("web assets copied into the Xcode project are current", () => {
  const files = ["index.html", "app.js", "styles.css", "manifest.webmanifest", "sw.js"];
  for (const file of files) {
    assert.equal(
      hash(join(ROOT, "www", file)),
      hash(join(IOS_APP, "public", file)),
      `${file} must be synchronized with npm run ios:sync`
    );
  }
});

test("App Store icon is a valid 1024 pixel PNG", () => {
  const iconPath = join(IOS_APP, "Assets.xcassets", "AppIcon.appiconset", "AppIcon-512@2x.png");
  assert.ok(statSync(iconPath).size > 100_000);
  const icon = readFileSync(iconPath);
  assert.equal(icon.toString("ascii", 1, 4), "PNG");
  assert.equal(icon.readUInt32BE(16), 1024);
  assert.equal(icon.readUInt32BE(20), 1024);
});
