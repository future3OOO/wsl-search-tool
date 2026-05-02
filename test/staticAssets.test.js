const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("index uses relative local assets for Electron loadFile", () => {
  const html = readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

  assert.match(html, /href="styles\.css"/);
  assert.match(html, /src="formPayload\.js"/);
  assert.match(html, /src="searchClient\.js"/);
  assert.match(html, /src="app\.js"/);
  assert.doesNotMatch(html, /(?:href|src)="\//);
});

test("index exposes source and root controls for WSL and Windows search", () => {
  const html = readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

  assert.match(html, /name="source"/);
  assert.match(html, /value="wsl"/);
  assert.match(html, /value="windows"/);
  assert.match(html, /value="all"/);
  assert.match(html, /name="root"/);
  assert.match(html, /name="windowsScope"/);
  assert.match(html, /name="windowsDrive"/);
  assert.match(html, /name="windowsRoot"/);
  assert.match(html, /value="profile"/);
  assert.match(html, /value="drive"/);
  assert.doesNotMatch(html, /name="windowsRoot"[^>]*value="all"/);
});

test("index defaults to filename searches", () => {
  const html = readFileSync(path.join(__dirname, "..", "public", "index.html"), "utf8");

  assert.match(html, /<input(?=[^>]*name="mode")(?=[^>]*value="filename")(?=[^>]*checked)[^>]*>/);
  assert.doesNotMatch(html, /<input(?=[^>]*name="mode")(?=[^>]*value="content")(?=[^>]*checked)[^>]*>/);
});

test("renderer uses normalized result target labels", () => {
  const script = readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");
  const payloadScript = readFileSync(path.join(__dirname, "..", "public", "formPayload.js"), "utf8");

  assert.match(script, /result\.target/);
  assert.match(script, /resultButton\.textContent\s*=\s*`\[\$\{result\.target\}\]\s\$\{result\.path\}`/);
  assert.match(script, /createSearchPayload/);
  assert.match(script, /listWindowsDrives/);
  assert.match(payloadScript, /source: formValue\(formData, "source"\)/);
});

test("renderer requires a custom Windows root only for custom scope", () => {
  const script = readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

  assert.match(script, /windowsRoot\.required\s*=\s*scope === "custom"/);
  assert.match(script, /if \(scope !== "custom"\) \{\s*windowsRoot\.value = "";\s*\}/);
});

test("renderer disables WSL root for Windows-only searches", () => {
  const script = readFileSync(path.join(__dirname, "..", "public", "app.js"), "utf8");

  assert.match(script, /root\.disabled\s*=\s*source\.value === "windows"/);
  assert.match(script, /source\.addEventListener\("change", setWindowsScopeState\)/);
});

test("README documents Windows search scope and caveats", () => {
  const readme = readFileSync(path.join(__dirname, "..", "README.md"), "utf8");

  assert.match(readme, /Windows search/);
  assert.match(readme, /Windows scope dropdown/);
  assert.match(readme, /all Windows drives/);
  assert.match(readme, /current Windows profile/);
  assert.match(readme, /defaults to filename search/);
  assert.match(readme, /Windows Search index/);
  assert.match(readme, /streaming filesystem scan/);
  assert.match(readme, /selected Windows root/);
  assert.match(readme, /FFF/);
});

test("Windows package bundles ripgrep for broad Windows filename search", () => {
  const packageJson = JSON.parse(readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));

  assert.match(packageJson.scripts["package:win"], /npm run ripgrep/);
  assert.match(packageJson.scripts["package:win"], /--extra-resource=assets\/rg\.exe/);
  assert.equal(packageJson.scripts.ripgrep, "node scripts/prepare-ripgrep.js");
});
