function exposeSearchBridge(contextBridge, ipcRenderer) {
  contextBridge.exposeInMainWorld("wslSearch", {
    async search(payload) {
      const response = await ipcRenderer.invoke("search:run", payload);
      requireOkResponse(response, "Search failed.");
      if (!Array.isArray(response.results)) {
        throw new Error("Search failed.");
      }
      return response.results;
    },
    async open(payload) {
      const response = await ipcRenderer.invoke("search:open", payload);
      requireOkResponse(response, "Could not open file.");
      return response;
    },
    async openFolder(payload) {
      const response = await ipcRenderer.invoke("search:openFolder", payload);
      requireOkResponse(response, "Could not open folder.");
      return response;
    },
    async listWindowsDrives() {
      const response = await ipcRenderer.invoke("search:listWindowsDrives");
      requireOkResponse(response, "Could not list Windows drives.");
      if (!Array.isArray(response.drives)) {
        throw new Error("Could not list Windows drives.");
      }
      return response.drives;
    },
  });
}

function requireOkResponse(response, fallbackMessage) {
  if (!response || response.ok !== true) {
    throw new Error((response && response.error) || fallbackMessage);
  }
}

if (typeof require !== "undefined") {
  try {
    const { contextBridge, ipcRenderer } = require("electron");
    if (contextBridge && ipcRenderer) {
      exposeSearchBridge(contextBridge, ipcRenderer);
    }
  } catch (error) {
    if (!error || error.code !== "MODULE_NOT_FOUND") {
      throw error;
    }
  }
}

module.exports = { exposeSearchBridge };
