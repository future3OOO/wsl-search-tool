const form = document.querySelector("#search-form");
const button = document.querySelector("#search-button");
const statusLabel = document.querySelector("#status");
const resultsList = document.querySelector("#results-list");
const source = document.querySelector("#source");
const root = document.querySelector("#root");
const windowsScope = document.querySelector("#windowsScope");
const windowsDrive = document.querySelector("#windowsDrive");
const windowsRoot = document.querySelector("#windowsRoot");
const searchClient = createSearchClient();
const resultMenu = document.createElement("div");
resultMenu.className = "result-menu";
resultMenu.hidden = true;
document.body.append(resultMenu);

async function openResult(result) {
  statusLabel.textContent = `Opening ${result.path}`;
  await searchClient.open(result);
  statusLabel.textContent = "Opened";
}

async function openResultFolder(result) {
  statusLabel.textContent = `Opening folder for ${result.path}`;
  await searchClient.openFolder(result);
  statusLabel.textContent = "Folder opened";
}

function hideResultMenu() {
  resultMenu.hidden = true;
  resultMenu.replaceChildren();
}

function showResultMenu(event, result) {
  event.preventDefault();
  const item = document.createElement("button");
  item.type = "button";
  item.textContent = "Open from folder";
  item.addEventListener("click", async () => {
    hideResultMenu();
    try {
      await openResultFolder(result);
    } catch (error) {
      statusLabel.textContent = error.message || "Could not open folder.";
    }
  });

  resultMenu.replaceChildren(item);
  resultMenu.style.left = `${event.clientX}px`;
  resultMenu.style.top = `${event.clientY}px`;
  resultMenu.hidden = false;
}

function setResults(results) {
  resultsList.replaceChildren();
  hideResultMenu();

  for (const result of results) {
    const item = document.createElement("li");
    const resultButton = document.createElement("button");
    resultButton.className = "result-button";
    resultButton.type = "button";
    resultButton.textContent = `[${result.target}] ${result.path}`;
    resultButton.addEventListener("click", async () => {
      resultButton.disabled = true;
      try {
        await openResult(result);
      } catch (error) {
        statusLabel.textContent = error.message || "Could not open file.";
      } finally {
        resultButton.disabled = false;
      }
    });
    resultButton.addEventListener("contextmenu", (event) => showResultMenu(event, result));
    item.append(resultButton);
    resultsList.append(item);
  }
}

function setWindowsScopeState() {
  const scope = windowsScope.value;
  root.disabled = source.value === "windows";
  windowsDrive.disabled = scope !== "drive";
  windowsRoot.disabled = scope !== "custom";
  windowsRoot.required = scope === "custom";
  if (scope !== "custom") {
    windowsRoot.value = "";
  }
}

function setWindowsDriveOptions(drives) {
  windowsDrive.replaceChildren();
  for (const drive of drives) {
    const option = document.createElement("option");
    option.value = drive;
    option.textContent = drive;
    windowsDrive.append(option);
  }
}

async function loadWindowsDrives() {
  try {
    const drives = await searchClient.listWindowsDrives();
    if (drives.length > 0) {
      setWindowsDriveOptions(drives);
    }
  } catch (error) {
    statusLabel.textContent = error.message || "Could not list Windows drives.";
  } finally {
    setWindowsScopeState();
  }
}

function getFormPayload() {
  return createSearchPayload(new FormData(form));
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  button.disabled = true;
  statusLabel.textContent = "Searching...";
  setResults([]);

  try {
    const results = await searchClient.search(getFormPayload());
    setResults(results);
    statusLabel.textContent = `${results.length} result${results.length === 1 ? "" : "s"}`;
  } catch (error) {
    statusLabel.textContent = error.message || "Search failed.";
  } finally {
    button.disabled = false;
  }
});

document.addEventListener("click", hideResultMenu);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    hideResultMenu();
  }
});
source.addEventListener("change", setWindowsScopeState);
windowsScope.addEventListener("change", setWindowsScopeState);
setWindowsScopeState();
loadWindowsDrives();
