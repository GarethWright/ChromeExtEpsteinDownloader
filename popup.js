const DEFAULTS = {
  searchTerm: "",
  maxPages: 2000,
  downloadDelayMs: 25
};

const els = {
  searchTerm: document.getElementById("searchTerm"),
  maxPages: document.getElementById("maxPages"),
  downloadDelayMs: document.getElementById("downloadDelayMs"),
  startButton: document.getElementById("startButton"),
  statusText: document.getElementById("statusText"),
  meter: document.getElementById("meter"),
  pagesStat: document.getElementById("pagesStat"),
  rawHitsStat: document.getElementById("rawHitsStat"),
  filesFoundStat: document.getElementById("filesFoundStat"),
  downloadedStat: document.getElementById("downloadedStat"),
  failedStat: document.getElementById("failedStat")
};

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (Number.isNaN(num)) {
    return fallback;
  }

  return Math.max(min, Math.min(num, max));
}

function getConfigFromInputs() {
  return {
    searchTerm: String(els.searchTerm.value || "").trim(),
    maxPages: clampNumber(els.maxPages.value, 1, 5000, DEFAULTS.maxPages),
    downloadDelayMs: clampNumber(els.downloadDelayMs.value, 0, 2000, DEFAULTS.downloadDelayMs)
  };
}

function setInputs(config) {
  els.searchTerm.value = config.searchTerm || "";
  els.maxPages.value = String(config.maxPages ?? DEFAULTS.maxPages);
  els.downloadDelayMs.value = String(config.downloadDelayMs ?? DEFAULTS.downloadDelayMs);
}

function getProgressPercent(state) {
  if (state.status === "downloading") {
    const total = Math.max(Number(state.filesToDownload || 0), 1);
    const done = Number(state.downloaded || 0) + Number(state.failed || 0);
    return Math.min(100, Math.round((done / total) * 100));
  }

  if (state.status === "scraping") {
    const total = Math.max(Number(state.pagesTotal || 0), 1);
    const done = Number(state.pagesFetched || 0);
    return Math.min(100, Math.round((done / total) * 100));
  }

  if (state.status === "done") {
    return 100;
  }

  return 0;
}

function renderState(state) {
  const status = state?.status || "idle";
  const message = state?.message || "Ready.";

  els.statusText.textContent = message;
  els.pagesStat.textContent = `${state?.pagesFetched || 0} / ${state?.pagesTotal || 0}`;
  els.rawHitsStat.textContent = String(state?.totalHits || 0);
  els.filesFoundStat.textContent = String(state?.filesFound || 0);
  els.downloadedStat.textContent = `${state?.downloaded || 0} / ${state?.filesToDownload || 0}`;
  els.failedStat.textContent = String(state?.failed || 0);
  els.meter.style.width = `${getProgressPercent(state)}%`;

  const isRunning = status === "scraping" || status === "downloading";
  els.startButton.disabled = isRunning;
}

async function loadConfig() {
  const stored = await chrome.storage.local.get("config");
  const config = {
    ...DEFAULTS,
    ...(stored?.config || {})
  };
  setInputs(config);
}

async function saveConfig(config) {
  await chrome.storage.local.set({ config });
}

async function refreshStatus() {
  const response = await chrome.runtime.sendMessage({ type: "GET_STATUS" });
  if (response?.ok && response.payload) {
    renderState(response.payload);
  }
}

async function handleStart() {
  const config = getConfigFromInputs();

  if (!config.searchTerm) {
    renderState({
      status: "error",
      message: "Enter a search term.",
      pagesFetched: 0,
      pagesTotal: 0,
      filesFound: 0,
      downloaded: 0,
      filesToDownload: 0,
      failed: 0
    });
    return;
  }

  await saveConfig(config);

  const response = await chrome.runtime.sendMessage({
    type: "START_SCRAPE",
    payload: config
  });

  if (!response?.ok) {
    renderState({
      status: "error",
      message: response?.error || "Could not start scrape.",
      pagesFetched: 0,
      pagesTotal: 0,
      filesFound: 0,
      downloaded: 0,
      filesToDownload: 0,
      failed: 0
    });
    return;
  }

  await refreshStatus();
}

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === "STATUS_UPDATE" && message.payload) {
    renderState(message.payload);
  }
});

els.startButton.addEventListener("click", () => {
  handleStart().catch((error) => {
    renderState({
      status: "error",
      message: error?.message || "Unexpected popup error.",
      pagesFetched: 0,
      pagesTotal: 0,
      filesFound: 0,
      downloaded: 0,
      filesToDownload: 0,
      failed: 0
    });
  });
});

(async () => {
  await loadConfig();
  await refreshStatus();
})();
