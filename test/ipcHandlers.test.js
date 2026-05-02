const assert = require("node:assert/strict");
const test = require("node:test");

const { registerSearchIpcHandlers } = require("../src/electron/ipcHandlers");

test("registerSearchIpcHandlers delegates search and open calls", async () => {
  const handlers = new Map();
  const ipcMain = {
    handle(channel, handler) {
      handlers.set(channel, handler);
    },
  };
  const calls = [];

  registerSearchIpcHandlers(ipcMain, {
    runSearch: async (payload) => {
      calls.push(["search", payload]);
      return [{ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }];
    },
    openPath: async (payload) => {
      calls.push(["open", payload]);
    },
    openPathInFolder: async (payload) => {
      calls.push(["openFolder", payload]);
    },
    listWindowsDrives: async () => {
      calls.push(["listWindowsDrives"]);
      return ["C:\\", "D:\\"];
    },
  });

  assert.deepEqual(await handlers.get("search:run")({}, { query: "file" }), {
    ok: true,
    results: [{ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
  });
  assert.deepEqual(await handlers.get("search:open")({}, { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }), {
    ok: true,
  });
  assert.deepEqual(await handlers.get("search:openFolder")({}, { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }), {
    ok: true,
  });
  assert.deepEqual(await handlers.get("search:listWindowsDrives")({}), {
    ok: true,
    drives: ["C:\\", "D:\\"],
  });
  assert.deepEqual(calls, [
    ["search", { query: "file" }],
    ["open", { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
    ["openFolder", { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
    ["listWindowsDrives"],
  ]);
});

test("registerSearchIpcHandlers returns structured search errors", async () => {
  const handlers = new Map();
  const ipcMain = {
    handle(channel, handler) {
      handlers.set(channel, handler);
    },
  };

  registerSearchIpcHandlers(ipcMain, {
    runSearch: async () => {
      throw new Error("Command timed out.");
    },
  });

  assert.deepEqual(await handlers.get("search:run")({}, { query: "file" }), {
    ok: false,
    error: "Command timed out.",
  });
});
