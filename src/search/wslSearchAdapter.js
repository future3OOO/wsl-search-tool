const { spawn } = require("node:child_process");

const DEFAULT_ROOT = "/home";
const DEFAULT_MAX_RESULTS = 100;
const MAX_ALLOWED_RESULTS = 500;
const SEARCH_TIMEOUT_MS = 30000;
const OPEN_TIMEOUT_MS = 10000;
const WSL_SEARCH_TIMEOUT_SECONDS = 12;
const VALID_MODES = new Set(["content", "filename"]);
const VALID_MODIFIED_FILTERS = new Set(["", "1", "7", "30", "90"]);
const ALL_DISTROS = "all";
const PRUNED_DIRECTORY_NAMES = [".git", "node_modules", ".cache", ".venv", "__pycache__"];

function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function escapeWslCommandArgument(value) {
  return String(value).replace(/\$/g, "\\$");
}

function parsePositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, MAX_ALLOWED_RESULTS);
}

function splitSearchTerms(query) {
  return query.split(/\s+/).filter(Boolean);
}

function parseWslUncPath(value) {
  const normalized = String(value || "").trim().replace(/\\/g, "/");
  const match = normalized.match(/^\/\/wsl(?:\.localhost|\$)\/([^/]+)(\/.*)?$/i);
  if (!match || !match[1]) {
    return null;
  }
  return { distro: match[1], path: match[2] || "/" };
}

function normalizeWslRoot(root) {
  if (root === "/") {
    return root;
  }
  return root.replace(/\/+$/, "") || "/";
}

function buildPruneExpression() {
  return PRUNED_DIRECTORY_NAMES.map((name) => `-name ${shellQuote(name)}`).join(" -o ");
}

function buildFindPathsCommand(root) {
  const pruneExpression = buildPruneExpression();
  return `find ${root} \\( -type d \\( ${pruneExpression} \\) -prune \\) -o \\( -type f -o -type d \\) -print0 2>/dev/null`;
}

function buildFindDirectoriesCommand(root) {
  const pruneExpression = buildPruneExpression();
  return `find ${root} \\( -type d \\( ${pruneExpression} \\) -prune \\) -o -type d -print0 2>/dev/null`;
}

function buildRipgrepFilesCommand(root) {
  return `rg --files -0 --hidden --glob '!.git' --glob '!node_modules' --glob '!.cache' --glob '!.venv' --glob '!__pycache__' ${root}`;
}

function buildNullSeparatedTermFilters(query) {
  return splitSearchTerms(query)
    .map((term) => `grep -z -i -F -- ${shellQuote(term)}`)
    .join(" | ");
}

function buildPythonMtimeFilter(modifiedWithinDays, maxResults) {
  const script = [
    "import os, sys, time",
    "cutoff = time.time() - (int(sys.argv[1]) * 86400)",
    "limit = int(sys.argv[2])",
    "count = 0",
    "buffer = b''",
    "while True:",
    "    chunk = sys.stdin.buffer.read(65536)",
    "    if chunk:",
    "        parts = (buffer + chunk).split(b'\\0')",
    "        buffer = parts.pop()",
    "    else:",
    "        parts = buffer.split(b'\\0')",
    "        buffer = b''",
    "    for raw in parts:",
    "        if not raw:",
    "            continue",
    "        path = raw.decode('utf-8', 'surrogateescape')",
    "        try:",
    "            mtime = os.path.getmtime(path)",
    "        except OSError:",
    "            continue",
    "        if mtime >= cutoff:",
    "            sys.stdout.buffer.write(raw + b'\\0')",
    "            sys.stdout.buffer.flush()",
    "            count += 1",
    "            if count >= limit:",
    "                sys.exit(0)",
    "    if not chunk:",
    "        break",
  ].join("\n");
  const fallback = `xargs -0 -r -I{} find "{}" -maxdepth 0 -mtime -${modifiedWithinDays} -print0 2>/dev/null | head -z -n ${maxResults}`;
  return `if command -v python3 >/dev/null 2>&1; then python3 -c ${shellQuote(script)} ${modifiedWithinDays} ${maxResults}; else ${fallback}; fi`;
}

function validateSearchInput(input) {
  const root = String(input.root || DEFAULT_ROOT).trim();
  const rawQuery = String(input.query || "").trim();
  const wslUncPath = parseWslUncPath(rawQuery);
  const query = wslUncPath ? wslUncPath.path : rawQuery;
  const mode = String(input.mode || "content").trim();
  const distro = wslUncPath ? wslUncPath.distro : String(input.distro || ALL_DISTROS).trim();
  const modifiedWithinDays = String(input.modifiedWithinDays || "").trim();
  const maxResults = parsePositiveInteger(input.maxResults, DEFAULT_MAX_RESULTS);

  if (!query) {
    throw new Error("Search text is required.");
  }

  if (!VALID_MODES.has(mode)) {
    throw new Error("Unsupported search mode.");
  }

  if (!root.startsWith("/")) {
    throw new Error("Root must be a WSL absolute path, for example /home or /mnt/c/Users.");
  }

  if (!VALID_MODIFIED_FILTERS.has(modifiedWithinDays)) {
    throw new Error("Unsupported last edited filter.");
  }

  return { distro, root, query, mode, modifiedWithinDays, maxResults };
}

function buildDirectPathPrefix(search) {
  const root = shellQuote(normalizeWslRoot(search.root));
  const query = shellQuote(search.query);
  const output = search.modifiedWithinDays
    ? `find "$candidate" -maxdepth 0 -mtime -${search.modifiedWithinDays} -print0 2>/dev/null`
    : `printf '%s\\0' "$candidate"`;

  return [
    `root_path=${root}`,
    `candidate=${query}`,
    "under_root=0",
    "[ \"$root_path\" = \"/\" ] && under_root=1",
    "[ \"$candidate\" = \"$root_path\" ] && under_root=1",
    "case \"$candidate\" in \"$root_path\"/*) under_root=1 ;; esac",
    `if [ -e "$candidate" ] && [ "$under_root" = "1" ]; then ${output}; exit 0; fi`,
  ].join("; ");
}

function validateOpenInput(input) {
  const distro = String(input.distro || "").trim();
  const path = String(input.path || "").trim();

  if (!distro) {
    throw new Error("Distro is required to open a WSL result.");
  }

  if (!path.startsWith("/")) {
    throw new Error("Path must be a WSL absolute path.");
  }

  return { distro, path };
}

function buildSearchScript(search) {
  const root = shellQuote(search.root);
  const query = shellQuote(search.query);
  const maxResults = String(search.maxResults);
  const modifiedPredicate = search.modifiedWithinDays
    ? ` -mtime -${search.modifiedWithinDays}`
    : "";
  let searchCommand;

  if (search.mode === "filename") {
    const fastPathList = `{ ${buildRipgrepFilesCommand(root)}; ${buildFindDirectoriesCommand(root)}; } | ${buildNullSeparatedTermFilters(search.query)}`;
    const fallbackPathList = `${buildFindPathsCommand(root)} | ${buildNullSeparatedTermFilters(search.query)}`;
    const filteredFileList = search.modifiedWithinDays
      ? `${fastPathList} | ${buildPythonMtimeFilter(search.modifiedWithinDays, maxResults)}`
      : fastPathList;
    searchCommand = `${buildDirectPathPrefix(search)}; if command -v rg >/dev/null 2>&1; then ${filteredFileList}; else ${fallbackPathList}${modifiedPredicate ? ` | ${buildPythonMtimeFilter(search.modifiedWithinDays, maxResults)}` : ""}; fi | head -z -n ${maxResults}`;
    return escapeWslCommandArgument(`timeout ${WSL_SEARCH_TIMEOUT_SECONDS}s bash -lc ${shellQuote(searchCommand)}`);
  }

  if (search.modifiedWithinDays) {
    const mtimeFilter = buildPythonMtimeFilter(search.modifiedWithinDays, maxResults);
    searchCommand = `if command -v rg >/dev/null 2>&1; then rg -i -l -0 -F --hidden --glob '!.git' --glob '!node_modules' --glob '!.cache' --glob '!.venv' --glob '!__pycache__' -- ${query} ${root}; else grep -RIlZ --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.cache --exclude-dir=.venv --exclude-dir=__pycache__ -- ${query} ${root} 2>/dev/null; fi | ${mtimeFilter} | head -z -n ${maxResults}`;
    return escapeWslCommandArgument(`timeout ${WSL_SEARCH_TIMEOUT_SECONDS}s bash -lc ${shellQuote(searchCommand)}`);
  }

  searchCommand = `if command -v rg >/dev/null 2>&1; then rg -i -l -0 -F --hidden --glob '!.git' --glob '!node_modules' --glob '!.cache' -- ${query} ${root}; else grep -RIlZ --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.cache -- ${query} ${root} 2>/dev/null; fi | head -z -n ${maxResults}`;
  return escapeWslCommandArgument(`timeout ${WSL_SEARCH_TIMEOUT_SECONDS}s bash -lc ${shellQuote(searchCommand)}`);
}

function buildSearchCommand(input) {
  const search = validateSearchInput(input);
  return ["wsl.exe", "-d", search.distro, "--", "bash", "-lc", buildSearchScript(search)];
}

function buildListDistrosCommand() {
  return ["wsl.exe", "-l", "-q"];
}

function buildWindowsOpenCommand(windowsPath) {
  return [
    "powershell.exe",
    "-NoProfile",
    "-Command",
    "& { param($target) Start-Process -FilePath $target }",
    windowsPath,
  ];
}

function buildWindowsRevealCommand(windowsPath) {
  return [
    "powershell.exe",
    "-NoProfile",
    "-Command",
    "& { param($target) Start-Process -FilePath explorer.exe -ArgumentList ('/select,\"' + $target + '\"') }",
    windowsPath,
  ];
}

function parseSearchOutput(output, distro) {
  return String(output)
    .split("\0")
    .map((path) => path.trim())
    .filter(Boolean)
    .map((path) => ({ distro, path }));
}

function parseDistroList(output) {
  return String(output)
    .replace(/\0/g, "")
    .split(/\r?\n/)
    .map((name) => name.trim())
    .filter(Boolean);
}

function runCommand(command, timeoutMs) {
  return new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    const child = spawn(command[0], command.slice(1), {
      windowsHide: true,
      signal: controller.signal,
    });

    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timeout);
      if (controller.signal.aborted) {
        reject(new Error("Command timed out."));
        return;
      }

      if (code !== 0) {
        reject(new Error(stderr.trim() || `Command failed with exit code ${code}.`));
        return;
      }

      resolve(stdout);
    });
  });
}

async function runSearchInDistro(input) {
  const command = buildSearchCommand(input);
  const search = validateSearchInput(input);

  const stdout = await new Promise((resolve, reject) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
    const child = spawn(command[0], command.slice(1), {
      windowsHide: true,
      signal: controller.signal,
    });

    let stdout = "";
    let stderr = "";

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });

    child.on("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });

    child.on("close", (code) => {
      clearTimeout(timeout);
      if (controller.signal.aborted) {
        reject(new Error("Search timed out after 30 seconds."));
        return;
      }

      if (code !== 0 && code !== 1 && code !== 124) {
        reject(new Error(stderr.trim() || `WSL search failed with exit code ${code}.`));
        return;
      }

      resolve(stdout);
    });
  });

  return parseSearchOutput(stdout, search.distro);
}

async function listDistros() {
  const output = await runCommand(buildListDistrosCommand(), OPEN_TIMEOUT_MS);
  return parseDistroList(output);
}

async function runSearch(input) {
  const search = validateSearchInput(input);

  if (search.distro !== ALL_DISTROS) {
    return runSearchInDistro(search);
  }

  const distros = await listDistros();
  const perDistroLimit = Math.max(1, Math.ceil(search.maxResults / Math.max(distros.length, 1)));
  const resultSets = await Promise.all(
    distros.map((distro) =>
      runSearchInDistro({ ...search, distro, maxResults: perDistroLimit }).catch(() => [])
    )
  );

  return resultSets.flat().slice(0, search.maxResults);
}

async function openWslPath(input) {
  const { distro, path } = validateOpenInput(input);
  const windowsPath = (
    await runCommand(["wsl.exe", "-d", distro, "--", "wslpath", "-w", path], OPEN_TIMEOUT_MS)
  ).trim();

  if (!windowsPath) {
    throw new Error("WSL did not return a Windows path for this file.");
  }

  await runCommand(buildWindowsOpenCommand(windowsPath), OPEN_TIMEOUT_MS);
}

async function openWslPathInFolder(input) {
  const { distro, path } = validateOpenInput(input);
  const windowsPath = (
    await runCommand(["wsl.exe", "-d", distro, "--", "wslpath", "-w", path], OPEN_TIMEOUT_MS)
  ).trim();

  if (!windowsPath) {
    throw new Error("WSL did not return a Windows path for this file.");
  }

  await runCommand(buildWindowsRevealCommand(windowsPath), OPEN_TIMEOUT_MS);
}

module.exports = {
  buildListDistrosCommand,
  buildWindowsOpenCommand,
  buildWindowsRevealCommand,
  buildSearchCommand,
  openWslPathInFolder,
  openWslPath,
  parseDistroList,
  parseSearchOutput,
  runSearch,
  validateOpenInput,
  validateSearchInput,
};
