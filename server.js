const { createReadStream } = require("node:fs");
const { stat } = require("node:fs/promises");
const http = require("node:http");
const path = require("node:path");
const { URL } = require("node:url");

const { createSearchRuntime } = require("./src/search/searchRuntime");

const PORT = Number.parseInt(process.env.PORT || "3789", 10);
const PUBLIC_DIR = path.join(__dirname, "public");
const searchRuntime = createSearchRuntime();

const CONTENT_TYPES = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
};

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}

async function readRequestJson(request) {
  let body = "";
  for await (const chunk of request) {
    body += chunk;
    if (body.length > 10000) {
      throw new Error("Request body is too large.");
    }
  }
  return body ? JSON.parse(body) : {};
}

async function serveStatic(request, response, pathname) {
  const requestedPath = pathname === "/" ? "/index.html" : pathname;
  const filePath = path.normalize(path.join(PUBLIC_DIR, requestedPath));

  if (!filePath.startsWith(PUBLIC_DIR)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) {
      response.writeHead(404);
      response.end("Not found");
      return;
    }

    response.writeHead(200, {
      "Content-Type": CONTENT_TYPES[path.extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    createReadStream(filePath).pipe(response);
  } catch (error) {
    if (error && error.code === "ENOENT") {
      response.writeHead(404);
      response.end("Not found");
      return;
    }
    throw error;
  }
}

async function handleRequest(request, response) {
  const url = new URL(request.url, `http://${request.headers.host}`);

  if (request.method === "POST" && url.pathname === "/api/search") {
    try {
      const input = await readRequestJson(request);
      const results = await searchRuntime.runSearch(input);
      sendJson(response, 200, { results });
    } catch (error) {
      sendJson(response, 400, { error: error.message || "Search failed." });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/open") {
    try {
      const input = await readRequestJson(request);
      await searchRuntime.openPath(input);
      sendJson(response, 200, { ok: true });
    } catch (error) {
      sendJson(response, 400, { error: error.message || "Could not open file." });
    }
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/open-folder") {
    try {
      const input = await readRequestJson(request);
      await searchRuntime.openPathInFolder(input);
      sendJson(response, 200, { ok: true });
    } catch (error) {
      sendJson(response, 400, { error: error.message || "Could not open folder." });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/windows-drives") {
    try {
      const drives = await searchRuntime.listWindowsDrives();
      sendJson(response, 200, { drives });
    } catch (error) {
      sendJson(response, 400, { error: error.message || "Could not list Windows drives." });
    }
    return;
  }

  if (request.method === "GET") {
    await serveStatic(request, response, url.pathname);
    return;
  }

  response.writeHead(405);
  response.end("Method not allowed");
}

const server = http.createServer((request, response) => {
  handleRequest(request, response).catch((error) => {
    sendJson(response, 500, { error: error.message || "Internal server error." });
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`WSL Search Tool running at http://127.0.0.1:${PORT}`);
});
