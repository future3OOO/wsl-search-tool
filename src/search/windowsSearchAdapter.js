const { spawn } = require("node:child_process");
const { existsSync, statSync } = require("node:fs");
const path = require("node:path");

const DEFAULT_MAX_RESULTS = 100;
const MAX_ALLOWED_RESULTS = 500;
const OPEN_TIMEOUT_MS = 10000;
const SEARCH_TIMEOUT_MS = 30000;
const VALID_MODES = new Set(["content", "filename"]);
const VALID_MODIFIED_FILTERS = new Set(["", "1", "7", "30", "90"]);
const ALL_WINDOWS_DRIVES = "all";
const PRUNED_DIRECTORY_NAMES = ["AppData", "node_modules", ".git", ".cache", ".venv", "__pycache__", "dist"];

function parsePositiveInteger(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return fallback;
  }
  return Math.min(parsed, MAX_ALLOWED_RESULTS);
}

function isWindowsAbsolutePath(value) {
  return /^[a-zA-Z]:[\\/]/.test(value);
}

function normalizeWindowsRoot(value) {
  return value.replace(/\//g, "\\");
}

function normalizeComparableWindowsRoot(value) {
  return normalizeWindowsRoot(value).replace(/\\+$/, "").toLowerCase();
}

function resolveWindowsPath(value) {
  return path.win32.resolve(normalizeWindowsRoot(value));
}

function normalizeComparableResolvedWindowsPath(value) {
  return resolveWindowsPath(value).replace(/\\+$/, "").toLowerCase();
}

function driveTargetForPath(filePath) {
  const match = /^[a-zA-Z]:[\\/]/.exec(filePath);
  return match ? `${match[0][0].toUpperCase()}:\\` : "Windows";
}

function isPathWithinRoot(filePath, root) {
  const normalizedPath = normalizeComparableResolvedWindowsPath(filePath);
  const normalizedRoot = normalizeComparableResolvedWindowsPath(root);
  return normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}\\`);
}

function validateWindowsSearchInput(input) {
  const query = String(input.query || "").trim();
  const mode = String(input.mode || "filename").trim();
  const root = String(input.root || process.env.USERPROFILE || ALL_WINDOWS_DRIVES).trim();
  const modifiedWithinDays = String(input.modifiedWithinDays || "").trim();
  const maxResults = parsePositiveInteger(input.maxResults, DEFAULT_MAX_RESULTS);

  if (!query) {
    throw new Error("Search text is required.");
  }

  if (!VALID_MODES.has(mode)) {
    throw new Error("Unsupported search mode.");
  }

  if (root !== ALL_WINDOWS_DRIVES && !isWindowsAbsolutePath(root)) {
    throw new Error("Root must be a Windows absolute path or all.");
  }

  if (!VALID_MODIFIED_FILTERS.has(modifiedWithinDays)) {
    throw new Error("Unsupported last edited filter.");
  }

  return {
    query,
    mode,
    root: root === ALL_WINDOWS_DRIVES ? ALL_WINDOWS_DRIVES : normalizeWindowsRoot(root),
    modifiedWithinDays,
    maxResults,
  };
}

function validateWindowsOpenInput(input) {
  const path = String(input.path || "").trim();

  if (!isWindowsAbsolutePath(path)) {
    throw new Error("Path must be a Windows absolute path.");
  }

  return { path: normalizeWindowsRoot(path) };
}

function buildListWindowsDrivesCommand() {
  return [
    "powershell.exe",
    "-NoProfile",
    "-Command",
    "Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -match '^[A-Za-z]:\\\\$' } | ForEach-Object { $_.Root }",
  ];
}

function buildWindowsSearchCommand(search) {
  const config = {
    query: search.query,
    mode: search.mode,
    modifiedWithinDays: search.modifiedWithinDays,
    maxResults: Number(search.maxResults),
    roots: search.roots.map(normalizeWindowsRoot),
  };
  const configBase64 = Buffer.from(JSON.stringify(config), "utf8").toString("base64");

  const filenameSearchScript = [
    `$config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${configBase64}')) | ConvertFrom-Json`,
    "$query = [string]$config.query",
    "$modifiedWithinDays = [string]$config.modifiedWithinDays",
    "$maxResults = [int]$config.maxResults",
    "$roots = @($config.roots)",
    "$ErrorActionPreference = 'SilentlyContinue'",
    "$ProgressPreference = 'SilentlyContinue'",
    "$terms = @($query -split '\\s+' | Where-Object { $_ })",
    "function Escape-SqlLiteral([string]$value) { return $value.Replace(\"'\", \"''\") }",
    "function Escape-LikeLiteral([string]$value) { return (Escape-SqlLiteral $value).Replace('[', '[[]').Replace('%', '[%]').Replace('_', '[_]') }",
    "function Convert-ToSearchScope([string]$path) {",
    "  $fullPath = [IO.Path]::GetFullPath($path).TrimEnd([char]92)",
    "  $scopePath = $fullPath.Replace([char]92, [char]47)",
    "  if ($scopePath -match '^[A-Za-z]:$') { $scopePath += '/' }",
    "  return 'file:' + $scopePath",
    "}",
    "$scopeClauses = @()",
    "foreach ($root in $roots) {",
    "  if (Test-Path -LiteralPath $root -PathType Container) {",
    "    $scopeClauses += \"SCOPE = '\" + (Escape-SqlLiteral (Convert-ToSearchScope $root)) + \"'\"",
    "  }",
    "}",
    "if ($scopeClauses.Count -eq 0) { exit 0 }",
    "$whereClauses = @()",
    "$whereClauses += '(' + ($scopeClauses -join ' OR ') + ')'",
    "foreach ($term in $terms) {",
    "  $pathTerm = $term.Replace('/', [string][char]92)",
    "  $whereClauses += \"System.ItemPathDisplay LIKE '%\" + (Escape-LikeLiteral $pathTerm) + \"%'\"",
    "}",
    "if ($modifiedWithinDays) {",
    "  $cutoff = (Get-Date).AddDays(-[int]$modifiedWithinDays).ToString('yyyy-MM-ddTHH:mm:ss')",
    "  $whereClauses += \"System.DateModified >= '$cutoff'\"",
    "}",
    "$sql = \"SELECT TOP $maxResults System.ItemPathDisplay FROM SYSTEMINDEX WHERE \" + ($whereClauses -join ' AND ')",
    "$count = 0",
    "$connection = New-Object System.Data.OleDb.OleDbConnection \"Provider=Search.CollatorDSO;Extended Properties='Application=Windows';\"",
    "$reader = $null",
    "try {",
    "  $connection.Open()",
    "  $command = $connection.CreateCommand()",
    "  $command.CommandText = $sql",
    "  $reader = $command.ExecuteReader()",
    "  while ($reader.Read() -and $count -lt $maxResults) {",
    "    $path = [string]$reader.GetValue(0)",
    "    try { $file = Get-Item -LiteralPath $path -ErrorAction Stop } catch { continue }",
    "    [Console]::Out.Write($file.FullName + [char]0)",
    "    $count += 1",
    "  }",
    "} finally {",
    "  if ($reader) { $reader.Close() }",
    "  if ($connection.State -eq 'Open') { $connection.Close() }",
    "}",
  ].join("\n");

  const contentSearchScript = [
    `$config = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${configBase64}')) | ConvertFrom-Json`,
    "$query = [string]$config.query",
    "$modifiedWithinDays = [string]$config.modifiedWithinDays",
    "$maxResults = [int]$config.maxResults",
    "$roots = @($config.roots)",
    "$ErrorActionPreference = 'SilentlyContinue'",
    "$ProgressPreference = 'SilentlyContinue'",
    "$cutoff = if ($modifiedWithinDays) { (Get-Date).AddDays(-[int]$modifiedWithinDays) } else { $null }",
    `$prunedDirectoryNames = @(${PRUNED_DIRECTORY_NAMES.map((name) => `'${name}'`).join(", ")})`,
    "$count = 0",
    "$queue = [Collections.Generic.Queue[string]]::new()",
    "$visited = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)",
    "foreach ($root in $roots) {",
    "  if (Test-Path -LiteralPath $root -PathType Container) {",
    "    $fullRoot = [IO.Path]::GetFullPath($root)",
    "    if ($visited.Add($fullRoot)) { $queue.Enqueue($fullRoot) }",
    "  }",
    "}",
    "while ($queue.Count -gt 0 -and $count -lt $maxResults) {",
    "  $current = $queue.Dequeue()",
    "  Get-ChildItem -LiteralPath $current -Directory -Force -ErrorAction SilentlyContinue | ForEach-Object {",
    "    if (($_.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { return }",
    "    if ($prunedDirectoryNames -contains $_.Name) { return }",
    "    $fullChild = [IO.Path]::GetFullPath($_.FullName)",
    "    if ($visited.Add($fullChild)) { $queue.Enqueue($fullChild) }",
    "  }",
    "  $files = Get-ChildItem -LiteralPath $current -File -Force -ErrorAction SilentlyContinue",
    "  foreach ($file in $files) {",
    "    if ($cutoff -and $file.LastWriteTime -lt $cutoff) { continue }",
    "    $matched = Select-String -LiteralPath $file.FullName -Pattern $query -SimpleMatch -Quiet -ErrorAction SilentlyContinue",
    "    if ($matched) {",
    "      [Console]::Out.Write($file.FullName + [char]0)",
    "      $count += 1",
    "      if ($count -ge [int]$maxResults) { break }",
    "    }",
    "  }",
    "}",
  ].join("\n");
  const script = search.mode === "filename" ? filenameSearchScript : contentSearchScript;

  return [
    "powershell.exe",
    "-NoProfile",
    "-EncodedCommand",
    Buffer.from(script, "utf16le").toString("base64"),
  ];
}

function buildEncodedPathCommand(windowsPath, scriptLines) {
  const pathBase64 = Buffer.from(windowsPath, "utf8").toString("base64");
  const script = [
    `$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${pathBase64}'))`,
    ...scriptLines,
  ].join("\n");
  return [
    "powershell.exe",
    "-NoProfile",
    "-EncodedCommand",
    Buffer.from(script, "utf16le").toString("base64"),
  ];
}

function buildWindowsFileOpenCommand(windowsPath) {
  return buildEncodedPathCommand(windowsPath, ["Start-Process -FilePath $target"]);
}

function buildWindowsFileRevealCommand(windowsPath) {
  return buildEncodedPathCommand(windowsPath, [
    "Start-Process -FilePath explorer.exe -ArgumentList ('/select,\"' + $target + '\"')",
  ]);
}

function parseWindowsDriveList(output) {
  return String(output)
    .split(/\r?\n/)
    .map((root) => root.trim())
    .filter((root) => /^[a-zA-Z]:\\$/.test(root));
}

function parseWindowsSearchOutput(output) {
  return String(output)
    .split("\0")
    .map((path) => path.trim())
    .filter(Boolean)
    .map((path) => ({
      source: "windows",
      target: driveTargetForPath(path),
      path,
    }));
}

function stripPowerShellCliXml(stderr) {
  const text = String(stderr || "").trim();
  const markerIndex = text.indexOf("#< CLIXML");
  if (markerIndex < 0) {
    return text;
  }
  return text.slice(0, markerIndex).trim();
}

function commandFailureMessage(stderr, code) {
  return stripPowerShellCliXml(stderr) || `Command failed with exit code ${code}.`;
}

function readPackageRipgrepPath() {
  try {
    return require("@vscode/ripgrep").rgPath || "";
  } catch {
    return "";
  }
}

function resolveRipgrepPath(options = {}) {
  const fileExists = options.existsSync || existsSync;
  const resourcesPath = options.resourcesPath || process.resourcesPath;
  const packageRipgrepPath =
    Object.hasOwn(options, "packageRipgrepPath") ? options.packageRipgrepPath : readPackageRipgrepPath();
  const candidates = [
    resourcesPath ? path.join(resourcesPath, "rg.exe") : "",
    path.join(__dirname, "..", "..", "assets", "rg.exe"),
    packageRipgrepPath,
  ];

  return candidates.find((candidate) => candidate && fileExists(candidate)) || "rg";
}

function normalizeFilenameComparable(value) {
  return String(value || "").trim().toLowerCase().replace(/\\/g, "/");
}

function splitSearchTerms(query) {
  return normalizeFilenameComparable(query)
    .split(/\s+/)
    .filter(Boolean);
}

function matchesFilenameSearch(filePath, terms) {
  const candidate = normalizeFilenameComparable(filePath);
  return terms.every((term) => candidate.includes(term));
}

function isModifiedWithin(filePath, modifiedWithinDays, stats) {
  if (!modifiedWithinDays) {
    return true;
  }
  try {
    const cutoff = Date.now() - Number(modifiedWithinDays) * 86400000;
    return (stats || statSync(filePath)).mtimeMs >= cutoff;
  } catch {
    return false;
  }
}

function directFilePathResult(search, roots) {
  if (search.mode !== "filename" || !isWindowsAbsolutePath(search.query)) {
    return null;
  }

  const filePath = resolveWindowsPath(search.query);
  if (!roots.some((root) => isPathWithinRoot(filePath, root))) {
    return [];
  }

  try {
    const stats = statSync(filePath);
    if ((!stats.isFile() && !stats.isDirectory()) || !isModifiedWithin(filePath, search.modifiedWithinDays, stats)) {
      return [];
    }
  } catch {
    return [];
  }

  return [{ source: "windows", target: driveTargetForPath(filePath), path: filePath }];
}

function isPathLikeFilenameQuery(query) {
  const normalized = String(query || "").trim().replace(/\\/g, "/");
  return normalized.includes("/") || normalized.startsWith(".");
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
      reject(controller.signal.aborted ? new Error("Command timed out.") : error);
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      if (controller.signal.aborted) {
        reject(new Error("Command timed out."));
        return;
      }
      if (code !== 0) {
        reject(new Error(commandFailureMessage(stderr, code)));
        return;
      }
      resolve(stdout);
    });
  });
}

function runFilenameSearch(search, timeoutMs = SEARCH_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const terms = splitSearchTerms(search.query);
    const roots = search.roots.map(normalizeWindowsRoot);
    const maxResults = Number(search.maxResults);
    const results = [];
    let buffer = "";
    let settled = false;
    const child = spawn(
      resolveRipgrepPath(),
      [
        "--files",
        "-0",
        "--hidden",
        "--glob",
        "!.git",
        "--glob",
        "!node_modules",
        "--glob",
        "!.cache",
        "--glob",
        "!.venv",
        "--glob",
        "!__pycache__",
        "--glob",
        "!dist",
        ...roots,
      ],
      { windowsHide: true }
    );
    const timeout = setTimeout(() => finish(new Error("Command timed out.")), timeoutMs);

    function finish(error) {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timeout);
      if (!child.killed) {
        child.kill();
      }
      if (error) {
        reject(error);
        return;
      }
      resolve(results.join("\0") + (results.length ? "\0" : ""));
    }

    function addPath(filePath) {
      const path = filePath.trim();
      if (!path || !matchesFilenameSearch(path, terms) || !isModifiedWithin(path, search.modifiedWithinDays)) {
        return;
      }
      results.push(path);
      if (results.length >= maxResults) {
        finish();
      }
    }

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      const paths = buffer.split("\0");
      buffer = paths.pop();
      for (const filePath of paths) {
        addPath(filePath);
        if (settled) {
          return;
        }
      }
    });
    child.on("error", (error) => {
      finish(
        error && error.code === "ENOENT"
          ? new Error("ripgrep (rg.exe) was not found. Run npm run ripgrep to prepare it.")
          : error
      );
    });
    child.on("close", () => {
      if (buffer) {
        addPath(buffer);
      }
      finish();
    });
  });
}

function shouldUseFilesystemFilenameSearch(search, roots) {
  if (search.mode !== "filename") {
    return false;
  }
  const profileRoot = process.env.USERPROFILE ? normalizeComparableWindowsRoot(process.env.USERPROFILE) : "";
  return (
    search.root === ALL_WINDOWS_DRIVES ||
    isPathLikeFilenameQuery(search.query) ||
    roots.some((root) => normalizeComparableWindowsRoot(root) !== profileRoot)
  );
}

function createWindowsSearchAdapter(options = {}) {
  const execute = options.runCommand || runCommand;
  const executeFilenameSearch = options.runFilenameSearch || runFilenameSearch;

  async function listDrives() {
    return parseWindowsDriveList(await execute(buildListWindowsDrivesCommand(), OPEN_TIMEOUT_MS));
  }

  return {
    listDrives,
    async runSearch(input) {
      const search = validateWindowsSearchInput(input);
      const directRoots = search.root === ALL_WINDOWS_DRIVES ? [driveTargetForPath(search.query)] : [search.root];
      const directResult = directFilePathResult(search, directRoots);
      if (directResult) {
        return directResult.slice(0, search.maxResults);
      }

      const roots =
        search.root === ALL_WINDOWS_DRIVES
          ? await listDrives()
          : [search.root];

      if (roots.length === 0) {
        return [];
      }

      if (shouldUseFilesystemFilenameSearch(search, roots)) {
        const output = await executeFilenameSearch({ ...search, roots }, SEARCH_TIMEOUT_MS);
        return parseWindowsSearchOutput(output).slice(0, search.maxResults);
      }

      const output = await execute(buildWindowsSearchCommand({ ...search, roots }), SEARCH_TIMEOUT_MS);
      return parseWindowsSearchOutput(output).slice(0, search.maxResults);
    },
    async openPath(input) {
      const { path } = validateWindowsOpenInput(input);
      await execute(buildWindowsFileOpenCommand(path), OPEN_TIMEOUT_MS);
    },
    async openPathInFolder(input) {
      const { path } = validateWindowsOpenInput(input);
      await execute(buildWindowsFileRevealCommand(path), OPEN_TIMEOUT_MS);
    },
  };
}

module.exports = {
  buildListWindowsDrivesCommand,
  buildWindowsFileOpenCommand,
  buildWindowsFileRevealCommand,
  buildWindowsSearchCommand,
  commandFailureMessage,
  createWindowsSearchAdapter,
  parseWindowsDriveList,
  parseWindowsSearchOutput,
  resolveRipgrepPath,
  runCommand,
  runFilenameSearch,
  validateWindowsOpenInput,
  validateWindowsSearchInput,
};
