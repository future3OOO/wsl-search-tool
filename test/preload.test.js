const assert = require("node:assert/strict");
const test = require("node:test");

const { exposeSearchBridge } = require("../src/electron/preload");

test("exposeSearchBridge exposes a narrow search API", async () => {
  const exposed = {};
  const contextBridge = {
    exposeInMainWorld(name, api) {
      exposed[name] = api;
    },
  };
  const calls = [];
  const ipcRenderer = {
    invoke(channel, payload) {
      calls.push([channel, payload]);
      return Promise.resolve(
        channel === "search:run"
          ? { ok: true, results: [] }
          : channel === "search:listWindowsDrives"
            ? { ok: true, drives: ["C:\\"] }
            : { ok: true }
      );
    },
  };

  exposeSearchBridge(contextBridge, ipcRenderer);

  assert.deepEqual(Object.keys(exposed.wslSearch).sort(), ["listWindowsDrives", "open", "openFolder", "search"]);
  assert.deepEqual(await exposed.wslSearch.search({ query: "needle" }), []);
  assert.deepEqual(await exposed.wslSearch.listWindowsDrives(), ["C:\\"]);
  assert.deepEqual(await exposed.wslSearch.open({ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }), {
    ok: true,
  });
  assert.deepEqual(await exposed.wslSearch.openFolder({ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }), {
    ok: true,
  });
  assert.deepEqual(calls, [
    ["search:run", { query: "needle" }],
    ["search:listWindowsDrives", undefined],
    ["search:open", { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
    ["search:openFolder", { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
  ]);
});

test("exposeSearchBridge throws structured IPC errors", async () => {
  const exposed = {};
  const contextBridge = {
    exposeInMainWorld(name, api) {
      exposed[name] = api;
    },
  };
  const ipcRenderer = {
    invoke(channel) {
      if (channel === "search:open") {
        return Promise.resolve({ ok: false, error: "Could not open file." });
      }
      if (channel === "search:openFolder") {
        return Promise.resolve({ ok: false, error: "Could not open folder." });
      }
      return Promise.resolve({ ok: false, error: "Command timed out." });
    },
  };

  exposeSearchBridge(contextBridge, ipcRenderer);

  await assert.rejects(() => exposed.wslSearch.search({ query: "needle" }), /Command timed out/);
  await assert.rejects(
    () => exposed.wslSearch.open({ source: "windows", path: "C:\\tmp\\x.txt" }),
    /Could not open file/
  );
  await assert.rejects(
    () => exposed.wslSearch.openFolder({ source: "windows", path: "C:\\tmp\\x.txt" }),
    /Could not open folder/
  );
});
