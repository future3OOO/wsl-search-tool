const { copyFileSync, existsSync, mkdirSync, statSync } = require("node:fs");
const path = require("node:path");

const { rgPath } = require("@vscode/ripgrep");

const targetPath = path.join(__dirname, "..", "assets", "rg.exe");

if (!rgPath || !existsSync(rgPath)) {
  throw new Error("Unable to locate @vscode/ripgrep rg.exe.");
}

mkdirSync(path.dirname(targetPath), { recursive: true });

if (path.resolve(rgPath) !== path.resolve(targetPath)) {
  copyFileSync(rgPath, targetPath);
}

if (statSync(targetPath).size === 0) {
  throw new Error("Prepared ripgrep executable is empty.");
}

console.log(`Prepared ${targetPath}`);
