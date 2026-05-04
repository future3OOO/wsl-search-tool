const assert = require("node:assert/strict");
const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const test = require("node:test");

const {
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
} = require("../src/search/windowsSearchAdapter");

const IS_WINDOWS = process.platform === "win32";
const HAS_USERPROFILE = Boolean(process.env.USERPROFILE);

function driveTargetForTestPath(filePath) {
  return `${filePath[0].toUpperCase()}:\\`;
}

function decodePowerShellCommand(command) {
  return Buffer.from(command[3], "base64").toString("utf16le");
}

function extractCommandConfig(command) {
  const script = decodePowerShellCommand(command);
  const match = /FromBase64String\('([^']+)'\)/.exec(script);
  assert.ok(match, "encoded command should contain a base64 JSON config");
  return JSON.parse(Buffer.from(match[1], "base64").toString("utf8"));
}

function decodeEncodedPowerShellCommand(command) {
  return Buffer.from(command[3], "base64").toString("utf16le");
}

function extractEncodedPath(command) {
  const script = decodeEncodedPowerShellCommand(command);
  const match = /FromBase64String\('([^']+)'\)/.exec(script);
  assert.ok(match, "encoded command should contain a base64 path");
  return Buffer.from(match[1], "base64").toString("utf8");
}

test("parseWindowsDriveList returns filesystem drive roots", () => {
  assert.deepEqual(parseWindowsDriveList("C:\\\r\nD:\\\r\n"), ["C:\\", "D:\\"]);
});

test("commandFailureMessage strips PowerShell CLIXML progress noise", () => {
  const raw = "#< CLIXML\r\n<Objs><Obj><AV>Preparing modules for first use.</AV></Obj></Objs>";
  const message = commandFailureMessage(raw, 1);

  assert.equal(message, "Command failed with exit code 1.");
  assert.doesNotMatch(message, /CLIXML|Preparing modules/);
});

test("resolveRipgrepPath prefers the packaged Electron resource", () => {
  const resourcesPath = "C:\\Program Files\\WSL Search Tool\\resources";
  const packagedRipgrep = "C:\\Program Files\\WSL Search Tool\\resources\\rg.exe";

  assert.equal(
    resolveRipgrepPath({
      resourcesPath,
      existsSync: (candidate) => candidate === packagedRipgrep,
    }),
    packagedRipgrep
  );
});

test("resolveRipgrepPath falls back to PATH lookup when no bundled binary exists", () => {
  assert.equal(resolveRipgrepPath({ existsSync: () => false, packageRipgrepPath: "" }), "rg");
});

test("validateWindowsSearchInput rejects non-Windows roots", () => {
  assert.throws(
    () => validateWindowsSearchInput({ query: "file", mode: "filename", root: "/home" }),
    /Root must be a Windows absolute path or all/
  );
});

test("validateWindowsSearchInput defaults blank roots to the current Windows profile", () => {
  const input = validateWindowsSearchInput({ query: "file", mode: "filename", root: "" });
  const expected = (process.env.USERPROFILE || "all").replace(/\//g, "\\");

  assert.equal(input.root, expected);
});

test("validateWindowsSearchInput defaults to filename mode", () => {
  const input = validateWindowsSearchInput({ query: "file", root: "C:\\Users\\Me" });

  assert.equal(input.mode, "filename");
});

test("buildWindowsSearchCommand creates an indexed selected-root filename search", () => {
  const command = buildWindowsSearchCommand({
    query: "project notes",
    mode: "filename",
    modifiedWithinDays: "",
    maxResults: 25,
    roots: ["C:\\Users\\Me"],
  });

  assert.deepEqual(command.slice(0, 3), ["powershell.exe", "-NoProfile", "-EncodedCommand"]);
  assert.deepEqual(command.length, 4);
  const script = decodePowerShellCommand(command);
  assert.match(script, /Search\.CollatorDSO/);
  assert.match(script, /SYSTEMINDEX/);
  assert.match(script, /SELECT TOP \$maxResults/);
  assert.match(script, /System\.ItemPathDisplay/);
  assert.match(script, /Write\(\$file\.FullName \+ \[char\]0\)/);
  assert.deepEqual(extractCommandConfig(command), {
    query: "project notes",
    mode: "filename",
    modifiedWithinDays: "",
    maxResults: 25,
    roots: ["C:\\Users\\Me"],
  });
});

test("buildWindowsSearchCommand avoids filesystem walking for filename searches", () => {
  const command = buildWindowsSearchCommand({
    query: "fairway",
    mode: "filename",
    modifiedWithinDays: "",
    maxResults: 10,
    roots: ["C:\\Users\\Me"],
  });

  const script = decodePowerShellCommand(command);

  assert.match(script, /Search\.CollatorDSO/);
  assert.match(script, /System\.ItemPathDisplay/);
  assert.doesNotMatch(script, /System\.ItemTypeText <> 'File folder'/);
  assert.doesNotMatch(script, /PSIsContainer\) \{ continue \}/);
  assert.doesNotMatch(script, /Get-ChildItem -LiteralPath \$current -File/);
});

test("buildWindowsSearchCommand treats path-like filename terms as literal full-path terms", () => {
  const command = buildWindowsSearchCommand({
    query: "Downloads/deep-python-module-architecture-prd.md",
    mode: "filename",
    modifiedWithinDays: "",
    maxResults: 10,
    roots: ["C:\\Users\\Me"],
  });

  const script = decodePowerShellCommand(command);

  assert.match(script, /\$pathTerm = \$term\.Replace\('\//);
  assert.match(script, /System\.ItemPathDisplay LIKE/);
  assert.doesNotMatch(script, /System\.FileName LIKE/);
});

test("buildWindowsSearchCommand applies content and last-edited filters", () => {
  const command = buildWindowsSearchCommand({
    query: "rent ledger",
    mode: "content",
    modifiedWithinDays: "7",
    maxResults: 10,
    roots: ["D:\\"],
  });

  const script = decodePowerShellCommand(command);
  assert.match(script, /Select-String/);
  assert.match(script, /AddDays/);
  assert.equal(extractCommandConfig(command).mode, "content");
  assert.equal(extractCommandConfig(command).modifiedWithinDays, "7");
});

test("buildWindowsSearchCommand avoids content traversal loops", () => {
  const command = buildWindowsSearchCommand({
    query: "rent ledger",
    mode: "content",
    modifiedWithinDays: "",
    maxResults: 10,
    roots: ["D:\\"],
  });

  const script = decodePowerShellCommand(command);

  assert.match(script, /HashSet\[string\]/);
  assert.match(script, /ReparsePoint/);
  assert.match(script, /\$visited\.Add/);
});

test("parseWindowsSearchOutput returns normalized Windows results", () => {
  assert.deepEqual(parseWindowsSearchOutput("C:\\a.txt\0D:\\Folder\\b.txt\0"), [
    { source: "windows", target: "C:\\", path: "C:\\a.txt" },
    { source: "windows", target: "D:\\", path: "D:\\Folder\\b.txt" },
  ]);
});

test("validateWindowsOpenInput rejects non-Windows paths", () => {
  assert.throws(
    () => validateWindowsOpenInput({ source: "windows", path: "/home/me/file.txt" }),
    /Path must be a Windows absolute path/
  );
});

test("Windows open and reveal commands preserve paths with spaces", () => {
  const windowsPath = "C:\\Users\\Example User\\file.txt";
  const openCommand = buildWindowsFileOpenCommand(windowsPath);
  const revealCommand = buildWindowsFileRevealCommand(windowsPath);

  assert.deepEqual(openCommand.slice(0, 3), ["powershell.exe", "-NoProfile", "-EncodedCommand"]);
  assert.deepEqual(revealCommand.slice(0, 3), ["powershell.exe", "-NoProfile", "-EncodedCommand"]);
  assert.equal(extractEncodedPath(openCommand), windowsPath);
  assert.equal(extractEncodedPath(revealCommand), windowsPath);
  assert.match(decodeEncodedPowerShellCommand(openCommand), /Start-Process -FilePath \$target/);
  assert.match(decodeEncodedPowerShellCommand(revealCommand), /Start-Process -FilePath explorer\.exe/);
});

test("runSearch expands all Windows drives before searching", async () => {
  const calls = [];
  const filenameCalls = [];
  const adapter = createWindowsSearchAdapter({
    runCommand: async (command) => {
      calls.push(command);
      return calls.length === 1 ? "C:\\\r\nD:\\\r\n" : "D:\\result.txt\0";
    },
    runFilenameSearch: async (search) => {
      filenameCalls.push(search);
      return "D:\\result.txt\0";
    },
  });

  assert.deepEqual(await adapter.runSearch({ query: "result", mode: "filename", root: "all" }), [
    { source: "windows", target: "D:\\", path: "D:\\result.txt" },
  ]);
  assert.deepEqual(calls[0], buildListWindowsDrivesCommand());
  assert.deepEqual(filenameCalls[0].roots, ["C:\\", "D:\\"]);
});

test("runSearch uses filename filesystem search for all-drive filename searches", async () => {
  const commandCalls = [];
  const filenameCalls = [];
  const adapter = createWindowsSearchAdapter({
    runCommand: async (command) => {
      commandCalls.push(command);
      return "C:\\\r\nH:\\\r\n";
    },
    runFilenameSearch: async (search) => {
      filenameCalls.push(search);
      return "H:\\BookMap4.5\\License.rtf\0H:\\graft\\graft-wallet-cli.exe\0";
    },
  });

  assert.deepEqual(await adapter.runSearch({ query: "BookMap4.5", mode: "filename", root: "all" }), [
    { source: "windows", target: "H:\\", path: "H:\\BookMap4.5\\License.rtf" },
    { source: "windows", target: "H:\\", path: "H:\\graft\\graft-wallet-cli.exe" },
  ]);
  assert.deepEqual(commandCalls, [buildListWindowsDrivesCommand()]);
  assert.deepEqual(filenameCalls, [
    {
      query: "BookMap4.5",
      mode: "filename",
      root: "all",
      modifiedWithinDays: "",
      maxResults: 100,
      roots: ["C:\\", "H:\\"],
    },
  ]);
});

test("runSearch uses filename filesystem search for path-like profile filename searches", { skip: !HAS_USERPROFILE }, async () => {
  const commandCalls = [];
  const filenameCalls = [];
  const profileRoot = process.env.USERPROFILE.replace(/\//g, "\\");
  const adapter = createWindowsSearchAdapter({
    runCommand: async (command) => {
      commandCalls.push(command);
      return "indexed search should not run";
    },
    runFilenameSearch: async (search) => {
      filenameCalls.push(search);
      return `${profileRoot}\\.codex\\plans\\tdd-seam-and-deep-modules-prd-v2.md\0`;
    },
  });

  assert.deepEqual(
    await adapter.runSearch({
      query: ".codex/plans/tdd-seam-and-deep-modules-prd-v2.md",
      mode: "filename",
      root: profileRoot,
      maxResults: "10",
    }),
    [
      {
        source: "windows",
        target: driveTargetForTestPath(profileRoot),
        path: `${profileRoot}\\.codex\\plans\\tdd-seam-and-deep-modules-prd-v2.md`,
      },
    ]
  );
  assert.deepEqual(commandCalls, []);
  assert.deepEqual(filenameCalls[0].roots, [profileRoot]);
});

test("runSearch resolves a forward-slash Windows file path with spaces directly", { skip: !IS_WINDOWS }, async () => {
  const root = mkdtempSync(join(tmpdir(), "wsl-search path test-"));
  const directory = join(root, "test-driven development");
  const filePath = join(directory, "SKILL.md");
  mkdirSync(directory);
  writeFileSync(filePath, "skill");

  const adapter = createWindowsSearchAdapter({
    runCommand: async () => {
      throw new Error("broad search should not run");
    },
    runFilenameSearch: async () => {
      throw new Error("broad search should not run");
    },
  });

  try {
    assert.deepEqual(
      await adapter.runSearch({
        source: "windows",
        query: filePath.replace(/\\/g, "/"),
        mode: "filename",
        root,
        maxResults: "10",
      }),
      [{ source: "windows", target: driveTargetForTestPath(filePath), path: filePath }]
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("runSearch resolves an exact Windows directory path directly", { skip: !IS_WINDOWS }, async () => {
  const root = mkdtempSync(join(tmpdir(), "wsl-search-dir-path-test-"));
  const directory = join(root, ".codex-plans");
  mkdirSync(directory);

  const adapter = createWindowsSearchAdapter({
    runCommand: async () => {
      throw new Error("broad search should not run");
    },
    runFilenameSearch: async () => {
      throw new Error("broad search should not run");
    },
  });

  try {
    assert.deepEqual(
      await adapter.runSearch({
        source: "windows",
        query: directory,
        mode: "filename",
        root,
        maxResults: "10",
      }),
      [{ source: "windows", target: driveTargetForTestPath(directory), path: directory }]
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("runSearch does not let direct path queries escape a selected Windows root", { skip: !IS_WINDOWS }, async () => {
  const root = mkdtempSync(join(tmpdir(), "wsl-search-root-test-"));
  const selectedRoot = join(root, "selected");
  const outsideRoot = join(root, "outside");
  const outsideFile = join(outsideRoot, "secret.md");
  mkdirSync(selectedRoot);
  mkdirSync(outsideRoot);
  writeFileSync(outsideFile, "secret");

  const adapter = createWindowsSearchAdapter({
    runCommand: async () => {
      throw new Error("broad search should not run");
    },
    runFilenameSearch: async () => {
      throw new Error("broad search should not run");
    },
  });

  try {
    assert.deepEqual(
      await adapter.runSearch({
        source: "windows",
        query: `${selectedRoot}\\..\\outside\\secret.md`,
        mode: "filename",
        root: selectedRoot,
        maxResults: "10",
      }),
      []
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("runSearch treats Windows path-like content queries as content search text", { skip: !IS_WINDOWS }, async () => {
  const root = mkdtempSync(join(tmpdir(), "wsl-search-content-path-test-"));
  const pathLikeFile = join(root, "app.log");
  const contentHit = join(root, "content-hit.txt");
  const commandCalls = [];
  mkdirSync(root, { recursive: true });
  writeFileSync(pathLikeFile, "different content");
  writeFileSync(contentHit, pathLikeFile.replace(/\\/g, "/"));

  const adapter = createWindowsSearchAdapter({
    runCommand: async (command) => {
      commandCalls.push(command);
      return `${contentHit}\0`;
    },
    runFilenameSearch: async () => {
      throw new Error("filename search should not run for content mode.");
    },
  });

  try {
    assert.deepEqual(
      await adapter.runSearch({
        source: "windows",
        query: pathLikeFile.replace(/\\/g, "/"),
        mode: "content",
        root,
        maxResults: "10",
      }),
      [{ source: "windows", target: driveTargetForTestPath(contentHit), path: contentHit }]
    );
    assert.equal(commandCalls.length, 1);
    assert.equal(extractCommandConfig(commandCalls[0]).mode, "content");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("listDrives returns discovered Windows drive roots", async () => {
  const adapter = createWindowsSearchAdapter({
    runCommand: async () => "C:\\\r\nE:\\\r\n",
  });

  assert.deepEqual(await adapter.listDrives(), ["C:\\", "E:\\"]);
});

test("runFilenameSearch finds hidden dot paths and slash path fragments", { skip: !IS_WINDOWS }, async () => {
  const root = mkdtempSync(join(tmpdir(), "wsl-search-hidden-path-test-"));
  const directory = join(root, ".codex", "plans");
  const filePath = join(directory, "tdd-seam-and-deep-modules-prd-v2.md");
  mkdirSync(directory, { recursive: true });
  writeFileSync(filePath, "prd");

  try {
    const output = await runFilenameSearch(
      {
        query: ".codex/plans/tdd-seam-and-deep-modules-prd-v2.md",
        mode: "filename",
        root,
        modifiedWithinDays: "",
        maxResults: 10,
        roots: [root],
      },
      10000
    );

    assert.deepEqual(parseWindowsSearchOutput(output), [
      { source: "windows", target: driveTargetForTestPath(filePath), path: filePath },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("runSearch parses indexed filename results", { skip: !HAS_USERPROFILE }, async () => {
  const adapter = createWindowsSearchAdapter({
    runCommand: async () => "C:\\Users\\Me\\fairway-alpha.txt\0C:\\Users\\Me\\fairway-beta.txt\0",
  });
  const profileRoot = process.env.USERPROFILE.replace(/\//g, "\\");

  assert.deepEqual(
    await adapter.runSearch({
      source: "windows",
      query: "fairway",
      mode: "filename",
      root: profileRoot,
      maxResults: "1",
    }),
    [{ source: "windows", target: "C:\\", path: "C:\\Users\\Me\\fairway-alpha.txt" }]
  );
});

test("runSearch finds content matches in a selected Windows root", { skip: !IS_WINDOWS }, async () => {
  const root = mkdtempSync(join(tmpdir(), "wsl-search-windows-test-"));
  const filePath = join(root, "project-notes-smoke.txt");
  writeFileSync(filePath, "smoke-search-content");
  const adapter = createWindowsSearchAdapter();

  try {
    const contentResults = await adapter.runSearch({
      source: "windows",
      query: "smoke-search-content",
      mode: "content",
      root,
      maxResults: "5",
    });

    assert.equal(contentResults[0].path.endsWith("\\project-notes-smoke.txt"), true);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("runCommand reports aborted child processes as timeouts", { skip: !IS_WINDOWS }, async () => {
  await assert.rejects(
    () => runCommand(["powershell.exe", "-NoProfile", "-Command", "Start-Sleep -Milliseconds 100"], 1),
    /Command timed out/
  );
});
