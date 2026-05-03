const assert = require("node:assert/strict");
const test = require("node:test");

const { createSearchRuntime } = require("../src/search/searchRuntime");

test("runSearch returns normalized WSL results by default", async () => {
  const runtime = createSearchRuntime({
    wslAdapter: {
      runSearch: async (payload) => [{ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }],
    },
  });

  assert.deepEqual(await runtime.runSearch({ query: "file" }), [
    { source: "wsl", target: "Ubuntu-24.04", distro: "Ubuntu-24.04", path: "/home/me/file.txt" },
  ]);
});

test("runSearch routes Windows searches to the Windows adapter", async () => {
  const calls = [];
  const runtime = createSearchRuntime({
    windowsAdapter: {
      runSearch: async (payload) => {
        calls.push(payload);
        return [{ source: "windows", target: "C:\\", path: "C:\\file.txt" }];
      },
    },
  });

  assert.deepEqual(await runtime.runSearch({ source: "windows", query: "file", windowsRoot: "D:\\" }), [
    { source: "windows", target: "C:\\", path: "C:\\file.txt" },
  ]);
  assert.deepEqual(calls, [{ source: "windows", query: "file", windowsRoot: "D:\\", root: "D:\\" }]);
});

test("runSearch routes Windows path queries to Windows even when WSL is the default source", async () => {
  const calls = [];
  const runtime = createSearchRuntime({
    wslAdapter: {
      runSearch: async () => {
        throw new Error("WSL search should not run for a Windows path query.");
      },
    },
    windowsAdapter: {
      runSearch: async (payload) => {
        calls.push(payload);
        return [{ source: "windows", target: "C:\\", path: "C:\\Users\\Example User\\file.md" }];
      },
    },
  });

  assert.deepEqual(await runtime.runSearch({ query: "C:/Users/Example User/file.md", root: "/home" }), [
    { source: "windows", target: "C:\\", path: "C:\\Users\\Example User\\file.md" },
  ]);
  assert.deepEqual(calls, [
    { source: "windows", query: "C:/Users/Example User/file.md", windowsRoot: "all", root: "all" },
  ]);
});

test("runSearch routes Windows path queries to Windows without waiting for WSL when source is all", async () => {
  const calls = [];
  let wslCalls = 0;
  const runtime = createSearchRuntime({
    wslAdapter: {
      runSearch: async () => {
        wslCalls += 1;
        throw new Error("WSL search should not run for a Windows path query.");
      },
    },
    windowsAdapter: {
      runSearch: async (payload) => {
        calls.push(payload);
        return [{ source: "windows", target: "D:\\", path: "D:\\Projects\\file.md" }];
      },
    },
  });

  assert.deepEqual(
    await runtime.runSearch({
      source: "all",
      query: "D:/Projects/file.md",
      root: "/home",
      windowsRoot: "all",
      maxResults: "10",
    }),
    [{ source: "windows", target: "D:\\", path: "D:\\Projects\\file.md" }]
  );
  assert.deepEqual(calls, [
    { source: "windows", query: "D:/Projects/file.md", windowsRoot: "all", maxResults: 10, root: "all" },
  ]);
  assert.equal(wslCalls, 0);
});

test("runSearch keeps Windows path-like content queries on the default WSL source", async () => {
  const runtime = createSearchRuntime({
    wslAdapter: {
      runSearch: async (payload) => [{ distro: "Ubuntu-24.04", path: `/home/me/${payload.query}.txt` }],
    },
    windowsAdapter: {
      runSearch: async () => {
        throw new Error("Windows search should not run for WSL content search text.");
      },
    },
  });

  assert.deepEqual(await runtime.runSearch({ query: "C:/logs/app.log", mode: "content", root: "/home" }), [
    { source: "wsl", target: "Ubuntu-24.04", distro: "Ubuntu-24.04", path: "/home/me/C:/logs/app.log.txt" },
  ]);
});

test("runSearch keeps Windows path-like content queries on both sources when source is all", async () => {
  const calls = [];
  const runtime = createSearchRuntime({
    wslAdapter: {
      runSearch: async (payload) => {
        calls.push(["wsl", payload]);
        return [{ distro: "Ubuntu-24.04", path: "/home/me/content-hit.txt" }];
      },
    },
    windowsAdapter: {
      runSearch: async (payload) => {
        calls.push(["windows", payload]);
        return [{ source: "windows", target: "C:\\", path: "C:\\content-hit.txt" }];
      },
    },
  });

  assert.deepEqual(
    await runtime.runSearch({
      source: "all",
      query: "C:/logs/app.log",
      mode: "content",
      root: "/home",
      windowsRoot: "all",
      maxResults: "10",
    }),
    [
      { source: "wsl", target: "Ubuntu-24.04", distro: "Ubuntu-24.04", path: "/home/me/content-hit.txt" },
      { source: "windows", target: "C:\\", path: "C:\\content-hit.txt" },
    ]
  );
  assert.deepEqual(calls, [
    ["wsl", { source: "wsl", query: "C:/logs/app.log", mode: "content", root: "/home", windowsRoot: "all", maxResults: 10 }],
    ["windows", { source: "windows", query: "C:/logs/app.log", mode: "content", root: "all", windowsRoot: "all", maxResults: 10 }],
  ]);
});

test("runSearch leaves blank Windows root unset so the Windows adapter can use its default", async () => {
  const calls = [];
  const runtime = createSearchRuntime({
    windowsAdapter: {
      runSearch: async (payload) => {
        calls.push(payload);
        return [];
      },
    },
  });

  await runtime.runSearch({ source: "windows", query: "file", root: "/home", windowsRoot: "" });

  assert.deepEqual(calls, [{ source: "windows", query: "file", windowsRoot: "" }]);
});

test("runSearch combines WSL and Windows results", async () => {
  const calls = [];
  const runtime = createSearchRuntime({
    wslAdapter: {
      runSearch: async (payload) => {
        calls.push(["wsl", payload]);
        return [{ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }];
      },
    },
    windowsAdapter: {
      runSearch: async (payload) => {
        calls.push(["windows", payload]);
        return [{ source: "windows", target: "C:\\", path: "C:\\file.txt" }];
      },
    },
  });

  assert.deepEqual(await runtime.runSearch({ source: "all", query: "file", root: "/home", windowsRoot: "all", maxResults: "10" }), [
    { source: "wsl", target: "Ubuntu-24.04", distro: "Ubuntu-24.04", path: "/home/me/file.txt" },
    { source: "windows", target: "C:\\", path: "C:\\file.txt" },
  ]);
  assert.deepEqual(calls, [
    ["wsl", { source: "wsl", query: "file", root: "/home", windowsRoot: "all", maxResults: 10 }],
    ["windows", { source: "windows", query: "file", root: "all", windowsRoot: "all", maxResults: 10 }],
  ]);
});

test("runSearch does not split the combined result limit across adapters", async () => {
  const runtime = createSearchRuntime({
    wslAdapter: {
      runSearch: async (payload) =>
        Array.from({ length: payload.maxResults }, (_value, index) => ({
          distro: "Ubuntu-24.04",
          path: `/home/me/${index}.txt`,
        })),
    },
    windowsAdapter: {
      runSearch: async () => [],
    },
  });

  const results = await runtime.runSearch({ source: "all", query: "file", windowsRoot: "all", maxResults: "10" });

  assert.equal(results.length, 10);
});

test("runSearch returns combined results from the adapter that succeeds", async () => {
  const runtime = createSearchRuntime({
    wslAdapter: {
      runSearch: async () => {
        throw new Error("WSL unavailable.");
      },
    },
    windowsAdapter: {
      runSearch: async () => [{ source: "windows", target: "C:\\", path: "C:\\file.txt" }],
    },
  });

  assert.deepEqual(await runtime.runSearch({ source: "all", query: "file", windowsRoot: "all", maxResults: "10" }), [
    { source: "windows", target: "C:\\", path: "C:\\file.txt" },
  ]);
});

test("runSearch fails combined search when both adapters fail", async () => {
  const runtime = createSearchRuntime({
    wslAdapter: {
      runSearch: async () => {
        throw new Error("WSL unavailable.");
      },
    },
    windowsAdapter: {
      runSearch: async () => {
        throw new Error("Windows unavailable.");
      },
    },
  });

  await assert.rejects(
    () => runtime.runSearch({ source: "all", query: "file", windowsRoot: "all", maxResults: "10" }),
    /Search failed for WSL and Windows/
  );
});

test("openPath routes WSL results to the WSL adapter", async () => {
  const calls = [];
  const runtime = createSearchRuntime({
    wslAdapter: {
      openWslPath: async (payload) => calls.push(payload),
    },
  });

  await runtime.openPath({ source: "wsl", target: "Ubuntu-24.04", path: "/home/me/file.txt" });

  assert.deepEqual(calls, [{ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }]);
});

test("openPath routes Windows results to the Windows adapter", async () => {
  const calls = [];
  const runtime = createSearchRuntime({
    windowsAdapter: {
      openPath: async (payload) => calls.push(payload),
    },
  });

  await runtime.openPath({ source: "windows", target: "C:\\", path: "C:\\file.txt" });

  assert.deepEqual(calls, [{ source: "windows", target: "C:\\", path: "C:\\file.txt" }]);
});

test("openPathInFolder routes WSL results to the WSL adapter", async () => {
  const calls = [];
  const runtime = createSearchRuntime({
    wslAdapter: {
      openWslPathInFolder: async (payload) => calls.push(payload),
    },
  });

  await runtime.openPathInFolder({ source: "wsl", target: "Ubuntu-24.04", path: "/home/me/file.txt" });

  assert.deepEqual(calls, [{ distro: "Ubuntu-24.04", path: "/home/me/file.txt" }]);
});

test("openPathInFolder routes Windows results to the Windows adapter", async () => {
  const calls = [];
  const runtime = createSearchRuntime({
    windowsAdapter: {
      openPathInFolder: async (payload) => calls.push(payload),
    },
  });

  await runtime.openPathInFolder({ source: "windows", target: "C:\\", path: "C:\\file.txt" });

  assert.deepEqual(calls, [{ source: "windows", target: "C:\\", path: "C:\\file.txt" }]);
});

test("listWindowsDrives delegates to the Windows adapter", async () => {
  const runtime = createSearchRuntime({
    windowsAdapter: {
      listDrives: async () => ["C:\\", "D:\\"],
    },
  });

  assert.deepEqual(await runtime.listWindowsDrives(), ["C:\\", "D:\\"]);
});

test("runSearch rejects unsupported sources", async () => {
  const runtime = createSearchRuntime();

  await assert.rejects(
    () => runtime.runSearch({ source: "network", query: "file" }),
    /Unsupported search source/
  );
});
