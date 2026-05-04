const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildListDistrosCommand,
  buildWindowsOpenCommand,
  buildWindowsRevealCommand,
  buildSearchCommand,
  parseDistroList,
  parseSearchOutput,
  validateOpenInput,
  validateSearchInput,
} = require("../wslSearch");

test("validateSearchInput rejects missing query", () => {
  assert.throws(
    () => validateSearchInput({ root: "/home", query: "   ", mode: "content" }),
    /Search text is required/
  );
});

test("validateSearchInput rejects unsupported mode", () => {
  assert.throws(
    () => validateSearchInput({ root: "/home", query: "notes", mode: "owner" }),
    /Unsupported search mode/
  );
});

test("validateSearchInput rejects unsupported last edited filters", () => {
  assert.throws(
    () => validateSearchInput({ root: "/home", query: "notes", mode: "content", modifiedWithinDays: "2" }),
    /Unsupported last edited filter/
  );
});

test("buildSearchCommand creates a bounded content search", () => {
  const command = buildSearchCommand({
    distro: "Ubuntu-24.04",
    root: "/home/me",
    query: "rent ledger",
    mode: "content",
    maxResults: 25,
  });

  assert.deepEqual(command.slice(0, 6), ["wsl.exe", "-d", "Ubuntu-24.04", "--", "bash", "-lc"]);
  assert.match(command[6], /timeout 12s/);
  assert.match(command[6], /rg -i -l -0 -F/);
  assert.match(command[6], /head -z -n 25/);
  assert.match(command[6], /\/home\/me/);
  assert.doesNotMatch(command[6], /-mtime/);
});

test("buildSearchCommand creates a filename search", () => {
  const command = buildSearchCommand({
    distro: "Ubuntu-24.04",
    root: "/mnt/c/Users/Example User",
    query: "invoice",
    mode: "filename",
    maxResults: 10,
  });

  assert.match(command[6], /find/);
  assert.match(command[6], /-type f -o -type d/);
  assert.match(command[6], /grep -z -i -F/);
  assert.match(command[6], /timeout 12s/);
  assert.match(command[6], /head -z -n 10/);
});

test("buildSearchCommand adds last edited filter to filename search", () => {
  const command = buildSearchCommand({
    distro: "Ubuntu-24.04",
    root: "/home/me",
    query: "invoice",
    mode: "filename",
    modifiedWithinDays: "7",
    maxResults: 10,
  });

  assert.match(command[6], /rg --files -0/);
  assert.match(command[6], /grep -z -i -F/);
  assert.match(command[6], /-mtime -7/);
  assert.match(command[6], /python3 -c/);
  assert.match(command[6], /os\.path\.getmtime/);
  assert.match(command[6], /grep -z -i -F -- '\\''invoice'\\''/);
});

test("buildSearchCommand adds last edited filter to content search", () => {
  const command = buildSearchCommand({
    distro: "Ubuntu-24.04",
    root: "/home/me",
    query: "rent ledger",
    mode: "content",
    modifiedWithinDays: "30",
    maxResults: 10,
  });

  assert.match(command[6], /find/);
  assert.match(command[6], /-mtime -30/);
  assert.match(command[6], /rg -i -l -0 -F/);
  assert.match(command[6], /python3 -c/);
  assert.match(command[6], /os\.path\.getmtime/);
});

test("buildSearchCommand quotes filename search patterns for the shell", () => {
  const command = buildSearchCommand({
    distro: "Ubuntu-24.04",
    root: "/home/me",
    query: "$(touch /tmp/wsl-search-bad)",
    mode: "filename",
    maxResults: 10,
  });

  assert.match(command[6], /grep -z -i -F -- '\\''\\\$\(touch'\\''/);
  assert.match(command[6], /grep -z -i -F -- '\\''\/tmp\/wsl-search-bad\)'\\''/);
  assert.doesNotMatch(command[6], /\{;/);
});

test("buildSearchCommand turns spaced filename searches into required terms", () => {
  const command = buildSearchCommand({
    distro: "OpenCockLab",
    root: "/home",
    query: "project notes",
    mode: "filename",
    maxResults: 10,
  });

  assert.match(command[6], /grep -z -i -F -- '\\''project'\\''/);
  assert.match(command[6], /grep -z -i -F -- '\\''notes'\\''/);
});

test("buildSearchCommand includes directories in WSL filename searches", () => {
  const command = buildSearchCommand({
    distro: "OpenCockLab",
    root: "/home",
    query: "tdd-seam-and-deep-modules-prd-v2.md",
    mode: "filename",
    maxResults: 10,
  });

  assert.match(command[6], /-type f -o -type d/);
  assert.match(command[6], /grep -z -i -F/);
  assert.match(command[6], /tdd-seam-and-deep-modules-prd-v2\.md/);
});

test("buildSearchCommand resolves exact WSL path-like filename searches before broad search", () => {
  const command = buildSearchCommand({
    distro: "OpenCockLab",
    root: "/home",
    query: "/home/prop_/.codex/plans/tdd-seam-and-deep-modules-prd-v2.md",
    mode: "filename",
    maxResults: 10,
  });

  assert.match(command[6], /if \[ -e/);
  assert.match(command[6], /\\\$candidate/);
  assert.match(command[6], /\/home\/prop_\/\.codex\/plans\/tdd-seam-and-deep-modules-prd-v2\.md/);
});

test("buildSearchCommand normalizes WSL UNC filename path queries", () => {
  const command = buildSearchCommand({
    root: "/home",
    query: "\\\\wsl.localhost\\OpenCockLab\\home\\prop_\\.codex\\plans\\tdd-seam-and-deep-modules-prd-v2.md",
    mode: "filename",
    maxResults: 10,
  });

  assert.deepEqual(command.slice(0, 3), ["wsl.exe", "-d", "OpenCockLab"]);
  assert.match(command[6], /\/home\/prop_\/\.codex\/plans\/tdd-seam-and-deep-modules-prd-v2\.md/);
  assert.doesNotMatch(command[6], /wsl\.localhost/);
});

test("parseSearchOutput preserves paths with spaces", () => {
  const output = "/home/me/Rent Ledger.txt\0/mnt/c/Users/Example User/file.md\0";

  assert.deepEqual(parseSearchOutput(output, "Ubuntu-24.04"), [
    { distro: "Ubuntu-24.04", path: "/home/me/Rent Ledger.txt" },
    { distro: "Ubuntu-24.04", path: "/mnt/c/Users/Example User/file.md" },
  ]);
});

test("validateOpenInput rejects non-absolute WSL paths", () => {
  assert.throws(
    () => validateOpenInput({ distro: "Ubuntu-24.04", path: "relative/file.txt" }),
    /Path must be a WSL absolute path/
  );
});

test("validateOpenInput requires the distro that produced the result", () => {
  assert.throws(
    () => validateOpenInput({ path: "/home/me/file.txt" }),
    /Distro is required/
  );
});

test("buildWindowsOpenCommand passes the Windows path as an argument", () => {
  const command = buildWindowsOpenCommand("C:\\Users\\Example User\\file with spaces.txt");

  assert.deepEqual(command, [
    "powershell.exe",
    "-NoProfile",
    "-Command",
    "& { param($target) Start-Process -FilePath $target }",
    "C:\\Users\\Example User\\file with spaces.txt",
  ]);
});

test("buildWindowsRevealCommand asks Explorer to select the Windows path", () => {
  const command = buildWindowsRevealCommand("C:\\Users\\Example User\\file with spaces.txt");

  assert.deepEqual(command, [
    "powershell.exe",
    "-NoProfile",
    "-Command",
    "& { param($target) Start-Process -FilePath explorer.exe -ArgumentList ('/select,\"' + $target + '\"') }",
    "C:\\Users\\Example User\\file with spaces.txt",
  ]);
});

test("buildListDistrosCommand lists quiet WSL distro names", () => {
  assert.deepEqual(buildListDistrosCommand(), ["wsl.exe", "-l", "-q"]);
});

test("parseDistroList handles UTF-16-looking WSL output", () => {
  const output = "Ubuntu-24.04\r\nOpenCockLab\r\n"
    .split("")
    .join("\0");

  assert.deepEqual(parseDistroList(output), ["Ubuntu-24.04", "OpenCockLab"]);
});
