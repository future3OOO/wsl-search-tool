const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { createMainWindow } = require("../src/electron/window");

test("createMainWindow loads the local HTML with a secure preload", () => {
  const created = [];
  class BrowserWindow {
    constructor(options) {
      this.options = options;
      this.loadedFile = null;
      created.push(this);
    }

    loadFile(filePath) {
      this.loadedFile = filePath;
    }
  }

  const window = createMainWindow({
    BrowserWindow,
    appRoot: "C:\\app",
    iconPath: "C:\\icons\\wsl-search.ico",
  });

  assert.equal(window.loadedFile, path.join("C:\\app", "public", "index.html"));
  assert.equal(window.options.icon, "C:\\icons\\wsl-search.ico");
  assert.equal(window.options.webPreferences.nodeIntegration, false);
  assert.equal(window.options.webPreferences.contextIsolation, true);
  assert.equal(window.options.webPreferences.preload, path.join("C:\\app", "src", "electron", "preload.js"));
  assert.equal(created.length, 1);
});
