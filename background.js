const DEFAULT_STATE = {
  status: "idle",
  message: "Ready.",
  searchTerm: "",
  searchKey: "",
  totalHits: 0,
  pagesFetched: 0,
  pagesTotal: 0,
  filesFound: 0,
  filesToDownload: 0,
  downloaded: 0,
  failed: 0,
  startedAt: null,
  finishedAt: null
};

const runContext = {
  tabId: null,
  searchTerm: "",
  downloadDelayMs: 25,
  active: false
};

let state = { ...DEFAULT_STATE };

function sanitizeSegment(value) {
  return (value || "search")
    .replace(/[^a-z0-9._-]+/gi, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 80) || "search";
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function broadcastState() {
  chrome.runtime.sendMessage(
    {
      type: "STATUS_UPDATE",
      payload: state
    },
    () => {
      void chrome.runtime.lastError;
    }
  );
}

function setState(patch) {
  state = {
    ...state,
    ...patch
  };
  broadcastState();
}

function resetState() {
  state = { ...DEFAULT_STATE };
  broadcastState();
}

function isJusticeSearchTab(tab) {
  if (!tab?.url) {
    return false;
  }

  return /^https:\/\/www\.justice\.gov\/epstein\/search/i.test(tab.url);
}

async function getActiveJusticeTab() {
  const tabs = await chrome.tabs.query({
    active: true,
    lastFocusedWindow: true
  });

  const tab = tabs[0];
  if (!isJusticeSearchTab(tab)) {
    throw new Error("Open https://www.justice.gov/epstein/search in the active tab first.");
  }

  return tab;
}

async function startScrape(config) {
  if (runContext.active) {
    throw new Error("A scrape is already in progress.");
  }

  const searchTerm = String(config?.searchTerm || "").trim();
  const maxPages = Math.max(1, Math.min(Number(config?.maxPages || 2000), 5000));
  const downloadDelayMs = Math.max(0, Math.min(Number(config?.downloadDelayMs || 25), 2000));

  if (!searchTerm) {
    throw new Error("Search term is required.");
  }

  const tab = await getActiveJusticeTab();

  runContext.active = true;
  runContext.tabId = tab.id;
  runContext.searchTerm = searchTerm;
  runContext.downloadDelayMs = downloadDelayMs;

  setState({
    status: "scraping",
    message: "Scrape started.",
    searchTerm,
    searchKey: "",
    totalHits: 0,
    pagesFetched: 0,
    pagesTotal: maxPages,
    filesFound: 0,
    filesToDownload: 0,
    downloaded: 0,
    failed: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null
  });

  await chrome.tabs.sendMessage(tab.id, {
    type: "START_SCRAPE",
    payload: {
      searchTerm,
      maxPages
    }
  });
}

function stopRun() {
  runContext.active = false;
  runContext.tabId = null;
  runContext.searchTerm = "";
  runContext.downloadDelayMs = 25;
}

function parseExtension(filename) {
  const match = String(filename || "").match(/\.[a-z0-9]{1,8}$/i);
  return match ? match[0] : "";
}

function subfolderFromKey(key) {
  const normalized = String(key || "")
    .replace(/\\/g, "/")
    .split("/")
    .filter(Boolean);

  if (normalized.length <= 1) {
    return "uncategorized";
  }

  const parts = normalized.slice(0, -1).map((segment) => sanitizeSegment(segment)).filter(Boolean);
  return parts.length > 0 ? parts.join("/") : "uncategorized";
}

function buildIsoDateFolder(searchTerm) {
  const isoDate = new Date().toISOString().slice(0, 10);
  return `${isoDate}-${sanitizeSegment(searchTerm)}`;
}

async function probeFileStatus(url) {
  const encodedUrl = encodeURI(url);

  try {
    const headResponse = await fetch(encodedUrl, {
      method: "HEAD",
      redirect: "follow",
      credentials: "include"
    });

    if (headResponse.status !== 405 && headResponse.status !== 501) {
      return headResponse.status;
    }
  } catch {
    // Fall back to GET probe.
  }

  try {
    const getResponse = await fetch(encodedUrl, {
      method: "GET",
      redirect: "follow",
      credentials: "include",
      headers: {
        Range: "bytes=0-0"
      }
    });

    return getResponse.status;
  } catch {
    return null;
  }
}

async function writeMissing404Report(folder, searchTerm, missingFiles) {
  if (!Array.isArray(missingFiles) || missingFiles.length === 0) {
    return;
  }

  const lines = [
    `Missing file report`,
    `Generated: ${new Date().toISOString()}`,
    `Search term: ${searchTerm}`,
    `Missing count: ${missingFiles.length}`,
    ""
  ];

  for (const item of missingFiles) {
    lines.push(`- URL: ${item.url}`);
    lines.push(`  Filename: ${item.filename || ""}`);
    lines.push(`  Key: ${item.key || ""}`);
    lines.push("");
  }

  const content = lines.join("\n");
  const dataUrl = `data:text/plain;charset=utf-8,${encodeURIComponent(content)}`;

  await chrome.downloads.download({
    url: dataUrl,
    filename: `${folder}/404-missing-files.txt`,
    saveAs: false,
    conflictAction: "overwrite"
  });
}

async function downloadAllFiles(payload) {
  const files = Array.isArray(payload?.files) ? payload.files : [];
  const searchTerm = payload?.searchTerm || runContext.searchTerm || "search";

  const deduped = [];
  const seen = new Set();
  for (const file of files) {
    if (!file?.url || seen.has(file.url)) {
      continue;
    }
    seen.add(file.url);
    deduped.push(file);
  }

  if (deduped.length === 0) {
    setState({
      status: "done",
      message: "No files found for this search.",
      filesToDownload: 0,
      downloaded: 0,
      failed: 0,
      finishedAt: new Date().toISOString()
    });
    stopRun();
    return;
  }

  const folder = buildIsoDateFolder(searchTerm);
  const missing404 = [];

  setState({
    status: "downloading",
    message: "Downloading files...",
    filesToDownload: deduped.length,
    downloaded: 0,
    failed: 0
  });

  for (const [index, file] of deduped.entries()) {
    const rawFilename = file.filename || `file_${index + 1}`;
    const extension = parseExtension(rawFilename);
    const baseName = extension ? rawFilename.slice(0, -extension.length) : rawFilename;
    const safeName = sanitizeSegment(baseName || `file_${index + 1}`);
    const numberedName = `${String(index + 1).padStart(5, "0")}_${safeName}${extension}`;
    const subfolder = subfolderFromKey(file.key);
    const filename = `${folder}/${subfolder}/${numberedName}`;
    const downloadUrl = encodeURI(file.url);

    try {
      const statusCode = await probeFileStatus(file.url);
      if (statusCode === 404) {
        missing404.push({
          url: file.url,
          filename: rawFilename,
          key: file.key || ""
        });

        setState({
          failed: state.failed + 1,
          message: `404 missing file: ${rawFilename}`
        });

        continue;
      }

      await chrome.downloads.download({
        url: downloadUrl,
        filename,
        saveAs: false,
        conflictAction: "uniquify"
      });

      setState({
        downloaded: state.downloaded + 1,
        message: `Downloading files... (${index + 1}/${deduped.length})`
      });
    } catch (error) {
      setState({
        failed: state.failed + 1,
        message: `Download error on ${rawFilename}`
      });
      console.error("[Epstein Downloader] Download failed:", file.url, error);
    }

    if (runContext.downloadDelayMs > 0) {
      await delay(runContext.downloadDelayMs);
    }
  }

  await writeMissing404Report(folder, searchTerm, missing404);

  setState({
    status: "done",
    message: missing404.length > 0 ? `Scrape finished with ${missing404.length} missing files.` : "Scrape finished.",
    finishedAt: new Date().toISOString()
  });
  stopRun();
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "GET_STATUS") {
    sendResponse({
      ok: true,
      payload: state
    });
    return;
  }

  if (message?.type === "RESET_STATUS") {
    if (!runContext.active) {
      resetState();
    }

    sendResponse({ ok: true });
    return;
  }

  if (message?.type === "START_SCRAPE") {
    (async () => {
      try {
        await startScrape(message.payload || {});
        sendResponse({ ok: true });
      } catch (error) {
        setState({
          status: "error",
          message: error?.message || "Failed to start scrape.",
          finishedAt: new Date().toISOString()
        });
        stopRun();
        sendResponse({
          ok: false,
          error: error?.message || "Failed to start scrape."
        });
      }
    })();

    return true;
  }

  if (sender?.tab?.id && runContext.active && sender.tab.id !== runContext.tabId) {
    return;
  }

  if (message?.type === "SCRAPE_PROGRESS") {
    const progress = message.payload || {};
    setState({
      status: "scraping",
      message: progress.message || "Scraping pages...",
      searchTerm: progress.searchTerm || state.searchTerm,
      searchKey: progress.searchKey || state.searchKey,
      totalHits: Number(progress.totalHits || 0),
      pagesFetched: Number(progress.pagesFetched || 0),
      pagesTotal: Number(progress.pagesTotal || 0),
      filesFound: Number(progress.filesFound || 0)
    });
    return;
  }

  if (message?.type === "SCRAPE_ERROR") {
    setState({
      status: "error",
      message: message?.payload?.message || "Scrape failed.",
      finishedAt: new Date().toISOString()
    });
    stopRun();
    return;
  }

  if (message?.type === "SCRAPE_COMPLETE") {
    const payload = message.payload || {};

    setState({
      status: "downloading",
      message: "Starting downloads...",
      searchTerm: payload.searchTerm || state.searchTerm,
      searchKey: payload.searchKey || state.searchKey,
      totalHits: Number(payload.totalHits || state.totalHits || 0),
      pagesFetched: Number(payload.pagesFetched || state.pagesFetched || 0),
      pagesTotal: Number(payload.pagesTotal || state.pagesTotal || 0),
      filesFound: Array.isArray(payload.files) ? payload.files.length : state.filesFound
    });

    downloadAllFiles(payload).catch((error) => {
      setState({
        status: "error",
        message: error?.message || "Download stage failed.",
        finishedAt: new Date().toISOString()
      });
      stopRun();
    });
    return;
  }
});
