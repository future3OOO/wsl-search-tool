const assert = require("node:assert/strict");
const test = require("node:test");

const { createSearchClient } = require("../public/searchClient");

test("createSearchClient uses Electron bridge when available", async () => {
  const calls = [];
  const client = createSearchClient({
    wslSearch: {
      search: async (payload) => {
        calls.push(["search", payload]);
        return [{ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }];
      },
      open: async (payload) => {
        calls.push(["open", payload]);
        return { ok: true };
      },
      openFolder: async (payload) => {
        calls.push(["openFolder", payload]);
        return { ok: true };
      },
      listWindowsDrives: async () => {
        calls.push(["listWindowsDrives"]);
        return ["C:\\"];
      },
    },
  });

  const searchResult = await client.search({ query: "file" });
  const drives = await client.listWindowsDrives();
  const openResult = await client.open({ distro: "Ubuntu-24.04", path: "/home/me/file.txt" });
  const openFolderResult = await client.openFolder({ distro: "Ubuntu-24.04", path: "/home/me/file.txt" });

  assert.deepEqual(searchResult, [{ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }]);
  assert.deepEqual(drives, ["C:\\"]);
  assert.deepEqual(openResult, { ok: true });
  assert.deepEqual(openFolderResult, { ok: true });
  assert.deepEqual(calls, [
    ["search", { query: "file" }],
    ["listWindowsDrives"],
    ["open", { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
    ["openFolder", { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
  ]);
});

test("createSearchClient falls back to HTTP when Electron bridge is unavailable", async () => {
  const requests = [];
  const client = createSearchClient({
    fetch: async (url, options) => {
      requests.push([url, options ? JSON.parse(options.body) : null]);
      return {
        ok: true,
        json: async () =>
          url === "/api/search" ? { results: [] } : url === "/api/windows-drives" ? { drives: ["C:\\"] } : { ok: true },
      };
    },
  });

  assert.deepEqual(await client.search({ query: "missing" }), []);
  assert.deepEqual(await client.listWindowsDrives(), ["C:\\"]);
  assert.deepEqual(await client.open({ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }), { ok: true });
  assert.deepEqual(await client.openFolder({ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }), { ok: true });
  assert.deepEqual(requests, [
    ["/api/search", { query: "missing" }],
    ["/api/windows-drives", null],
    ["/api/open", { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
    ["/api/open-folder", { distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
  ]);
});

test("createSearchClient rejects malformed HTTP Windows drive lists", async () => {
  const client = createSearchClient({
    fetch: async () => ({
      ok: true,
      json: async () => ({ drives: ["C:\\", 1] }),
    }),
  });

  await assert.rejects(() => client.listWindowsDrives(), /Invalid response shape/);
});
