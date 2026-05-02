const path = require("node:path");

const APP_USER_MODEL_ID = "WslSearchTool.App";

function configureAppIdentity(app) {
  if (typeof app.setAppUserModelId === "function") {
    app.setAppUserModelId(APP_USER_MODEL_ID);
  }
}

function configureAppPaths(app, options = {}) {
  const localAppData = options.localAppData || process.env.LOCALAPPDATA;
  const appName = options.appName || "WSL Search Tool";

  if (!localAppData) {
    return;
  }

  const userDataPath = path.join(localAppData, appName);
  app.setPath("userData", userDataPath);
  app.setPath("cache", path.join(userDataPath, "Cache"));
}

module.exports = { APP_USER_MODEL_ID, configureAppIdentity, configureAppPaths };
