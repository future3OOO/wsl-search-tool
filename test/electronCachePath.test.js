const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { configureAppIdentity, configureAppPaths } = require("../src/electron/appPaths");

test("configureAppPaths sets Electron userData and cache under local app data", () => {
  const calls = [];
  const app = {
    setPath(name, value) {
      calls.push([name, value]);
    },
  };

  configureAppPaths(app, {
    localAppData: "C:\\Users\\Me\\AppData\\Local",
    appName: "WSL Search Tool",
  });

  assert.deepEqual(calls, [
    ["userData", path.join("C:\\Users\\Me\\AppData\\Local", "WSL Search Tool")],
    ["cache", path.join("C:\\Users\\Me\\AppData\\Local", "WSL Search Tool", "Cache")],
  ]);
});

test("configureAppIdentity sets a stable Windows app user model id", () => {
  const calls = [];
  const app = {
    setAppUserModelId(value) {
      calls.push(value);
    },
  };

  configureAppIdentity(app);

  assert.deepEqual(calls, ["WslSearchTool.App"]);
});
