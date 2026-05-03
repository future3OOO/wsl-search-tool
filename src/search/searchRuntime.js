const defaultWslAdapter = require("./wslSearchAdapter");
const { createWindowsSearchAdapter } = require("./windowsSearchAdapter");

const SOURCE_WSL = "wsl";
const SOURCE_WINDOWS = "windows";
const SOURCE_ALL = "all";
const ALL_WINDOWS_DRIVES = "all";
const DEFAULT_MAX_RESULTS = 100;
const MAX_ALLOWED_RESULTS = 500;
const VALID_SOURCES = new Set([SOURCE_WSL, SOURCE_WINDOWS, SOURCE_ALL]);

function parsePositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, MAX_ALLOWED_RESULTS);
}

function searchSource(input) {
  const source = String(input.source || SOURCE_WSL).trim();
  if (!VALID_SOURCES.has(source)) {
    throw new Error("Unsupported search source.");
  }
  return source;
}

function isWindowsPathQuery(value) {
  return /^[a-zA-Z]:[\\/]/.test(String(value || "").trim());
}

function isFilenameMode(value) {
  return String(value || "filename").trim() === "filename";
}

function normalizeWslResult(result) {
  return {
    source: SOURCE_WSL,
    target: result.distro,
    distro: result.distro,
    path: result.path,
  };
}

function wslOpenPayload(result) {
  return {
    distro: result.target || result.distro,
    path: result.path,
  };
}

function windowsSearchPayload(payload, maxResults) {
  const windowsRoot = String(payload.windowsRoot || "").trim();
  const fallbackRoot = payload.windowsRoot === undefined ? String(payload.root || "").trim() : "";
  const root = windowsRoot || fallbackRoot;
  const { root: _root, ...rest } = payload;
  const nextPayload = { ...rest, source: SOURCE_WINDOWS };
  if (root) {
    nextPayload.root = root;
  }
  if (maxResults || payload.maxResults) {
    nextPayload.maxResults = maxResults || payload.maxResults;
  }
  return nextPayload;
}

function createSearchRuntime(options = {}) {
  const wslAdapter = options.wslAdapter || defaultWslAdapter;
  const windowsAdapter = options.windowsAdapter || createWindowsSearchAdapter();

  return {
    async runSearch(payload) {
      const source = searchSource(payload);

      if (source === SOURCE_WINDOWS) {
        return windowsAdapter.runSearch(windowsSearchPayload(payload));
      }

      if ((source === SOURCE_WSL || source === SOURCE_ALL) && isFilenameMode(payload.mode) && isWindowsPathQuery(payload.query)) {
        const pathPayload = { ...payload, source: SOURCE_WINDOWS, windowsRoot: ALL_WINDOWS_DRIVES };
        if (source === SOURCE_ALL) {
          pathPayload.maxResults = parsePositiveInteger(payload.maxResults, DEFAULT_MAX_RESULTS);
        }
        return windowsAdapter.runSearch(windowsSearchPayload(pathPayload));
      }

      if (source === SOURCE_ALL) {
        const maxResults = parsePositiveInteger(payload.maxResults, DEFAULT_MAX_RESULTS);
        const [wslOutcome, windowsOutcome] = await Promise.allSettled([
          wslAdapter.runSearch({ ...payload, source: SOURCE_WSL, maxResults }),
          windowsAdapter.runSearch(windowsSearchPayload(payload, maxResults)),
        ]);
        if (wslOutcome.status === "rejected" && windowsOutcome.status === "rejected") {
          throw new Error("Search failed for WSL and Windows.");
        }
        const wslResults = wslOutcome.status === "fulfilled" ? wslOutcome.value : [];
        const windowsResults = windowsOutcome.status === "fulfilled" ? windowsOutcome.value : [];
        return [...wslResults.map(normalizeWslResult), ...windowsResults].slice(0, maxResults);
      }

      const results = await wslAdapter.runSearch(payload);
      return results.map(normalizeWslResult);
    },
    openPath(payload) {
      if (payload.source === SOURCE_WINDOWS) {
        return windowsAdapter.openPath(payload);
      }
      return wslAdapter.openWslPath(wslOpenPayload(payload));
    },
    openPathInFolder(payload) {
      if (payload.source === SOURCE_WINDOWS) {
        return windowsAdapter.openPathInFolder(payload);
      }
      return wslAdapter.openWslPathInFolder(wslOpenPayload(payload));
    },
    listWindowsDrives() {
      return windowsAdapter.listDrives();
    },
  };
}

module.exports = { createSearchRuntime };
