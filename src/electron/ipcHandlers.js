function registerSearchIpcHandlers(ipcMain, searchRuntime) {
  ipcMain.handle("search:run", async (_event, payload) => {
    try {
      return { ok: true, results: await searchRuntime.runSearch(payload) };
    } catch (error) {
      return { ok: false, error: errorMessage(error, "Search failed.") };
    }
  });
  ipcMain.handle("search:open", async (_event, payload) => {
    try {
      await searchRuntime.openPath(payload);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error, "Could not open file.") };
    }
  });
  ipcMain.handle("search:openFolder", async (_event, payload) => {
    try {
      await searchRuntime.openPathInFolder(payload);
      return { ok: true };
    } catch (error) {
      return { ok: false, error: errorMessage(error, "Could not open folder.") };
    }
  });
  ipcMain.handle("search:listWindowsDrives", async () => {
    try {
      return { ok: true, drives: await searchRuntime.listWindowsDrives() };
    } catch (error) {
      return { ok: false, error: errorMessage(error, "Could not list Windows drives.") };
    }
  });
}

function errorMessage(error, fallback) {
  return error && typeof error.message === "string" && error.message.trim() ? error.message : fallback;
}

module.exports = { registerSearchIpcHandlers };
