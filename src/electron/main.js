const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path");

const { configureAppIdentity, configureAppPaths } = require("./appPaths");
const { createMainWindow } = require("./window");
const { registerSearchIpcHandlers } = require("./ipcHandlers");
const { createSearchRuntime } = require("../search/searchRuntime");

configureAppPaths(app);
configureAppIdentity(app);
registerSearchIpcHandlers(ipcMain, createSearchRuntime());
const appRoot = path.resolve(__dirname, "..", "..");
const iconPath = app.isPackaged ? path.join(process.resourcesPath, "icon.ico") : path.join(appRoot, "assets", "icon.ico");

async function startApp() {
  await app.whenReady();
  createMainWindow({ BrowserWindow, appRoot, iconPath });

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow({ BrowserWindow, appRoot, iconPath });
    }
  });
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

startApp();
