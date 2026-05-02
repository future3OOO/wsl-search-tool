(function initSearchClient(root) {
  function requireOkResponse(response, payload, fallbackMessage) {
    if (!response.ok) {
      throw new Error((payload && payload.error) || fallbackMessage);
    }
  }

  async function postJson(fetchImpl, url, payload, fallbackMessage) {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const responsePayload = await response.json();
    requireOkResponse(response, responsePayload, fallbackMessage);
    return responsePayload;
  }

  async function getJson(fetchImpl, url, fallbackMessage) {
    const response = await fetchImpl(url);
    const responsePayload = await response.json();
    requireOkResponse(response, responsePayload, fallbackMessage);
    return responsePayload;
  }

  function createSearchClient(scope) {
    const runtime = scope || root;
    if (runtime.wslSearch) {
      return {
        search(payload) {
          return runtime.wslSearch.search(payload);
        },
        open(payload) {
          return runtime.wslSearch.open(payload);
        },
        openFolder(payload) {
          return runtime.wslSearch.openFolder(payload);
        },
        listWindowsDrives() {
          return runtime.wslSearch.listWindowsDrives();
        },
      };
    }

    const fetchImpl = runtime.fetch;
    return {
      async search(payload) {
        const responsePayload = await postJson(fetchImpl, "/api/search", payload, "Search failed.");
        return responsePayload.results;
      },
      open(payload) {
        return postJson(fetchImpl, "/api/open", payload, "Could not open file.");
      },
      openFolder(payload) {
        return postJson(fetchImpl, "/api/open-folder", payload, "Could not open folder.");
      },
      async listWindowsDrives() {
        const responsePayload = await getJson(fetchImpl, "/api/windows-drives", "Could not list Windows drives.");
        if (!Array.isArray(responsePayload.drives) || !responsePayload.drives.every((drive) => typeof drive === "string")) {
          throw new Error("Invalid response shape: drives must be an array of strings.");
        }
        return responsePayload.drives;
      },
    };
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = { createSearchClient };
  }
  root.createSearchClient = createSearchClient;
})(typeof globalThis !== "undefined" ? globalThis : window);
