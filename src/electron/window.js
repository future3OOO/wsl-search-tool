const path = require("node:path");

function createMainWindow({ BrowserWindow, appRoot, iconPath }) {
  const mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 760,
    minHeight: 520,
    icon: iconPath,
    title: "WSL Search",
    webPreferences: {
      preload: path.join(appRoot, "src", "electron", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(appRoot, "public", "index.html"));
  return mainWindow;
}

module.exports = { createMainWindow };
