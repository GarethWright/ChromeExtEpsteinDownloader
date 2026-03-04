(() => {
  const SOURCE = "epstein-downloader";
  const SEARCH_PATH = "/multimedia-search";
  const MAX_PAGES_CAP = 5000;

  let activeRun = false;

  function normalizeFilename(fileUrl, fallbackName) {
    if (fallbackName) {
      return fallbackName;
    }

    try {
      const parsed = new URL(fileUrl);
      return decodeURIComponent(parsed.pathname.split("/").pop() || "document");
    } catch {
      return "document";
    }
  }

  function parseDownloadEntries(payload) {
    const hits = payload?.hits?.hits;
    if (!Array.isArray(hits)) {
      return [];
    }

    const entries = [];
    for (const hit of hits) {
      const source = hit?._source;
      const fileUrl = source?.ORIGIN_FILE_URI;
      if (!fileUrl) {
        continue;
      }

      entries.push({
        url: fileUrl,
        filename: normalizeFilename(fileUrl, source?.ORIGIN_FILE_NAME),
        key: source?.key || "",
        documentId: source?.documentId || ""
      });
    }

    return entries;
  }

  function emit(type, payload) {
    window.postMessage(
      {
        source: SOURCE,
        type,
        payload
      },
      "*"
    );
  }

  function makeSearchUrl(searchTerm, page) {
    const url = new URL(SEARCH_PATH, window.location.origin);
    url.searchParams.set("keys", searchTerm);
    url.searchParams.set("page", String(page));
    return url;
  }

  async function fetchSearchPage(searchTerm, page) {
    const url = makeSearchUrl(searchTerm, page);
    const response = await fetch(url.toString(), {
      credentials: "include",
      headers: {
        accept: "*/*",
        "x-queueit-ajaxpageurl": encodeURIComponent(window.location.href)
      }
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} on page ${page}`);
    }

    return response.json();
  }

  function buildSearchKey(searchTerm) {
    const url = new URL(SEARCH_PATH, window.location.origin);
    url.searchParams.set("keys", searchTerm);
    return `${url.pathname}?${url.searchParams.toString()}`;
  }

  async function scrapeAllPages(config) {
    if (activeRun) {
      emit("SCRAPE_ERROR", { message: "A scrape is already running in this tab." });
      return;
    }

    const searchTerm = String(config?.searchTerm || "").trim();
    const maxPages = Math.max(1, Math.min(Number(config?.maxPages || MAX_PAGES_CAP), MAX_PAGES_CAP));

    if (!searchTerm) {
      emit("SCRAPE_ERROR", { message: "Search term is required." });
      return;
    }

    activeRun = true;
    const searchKey = buildSearchKey(searchTerm);

    try {
      const uniqueFiles = new Map();
      let pagesFetched = 0;
      let totalHits = 0;
      let pagesTotal = maxPages;

      for (let currentPage = 1; currentPage <= maxPages; currentPage += 1) {
        const payload = await fetchSearchPage(searchTerm, currentPage);
        const entries = parseDownloadEntries(payload);

        if (currentPage === 1) {
          totalHits = Number(payload?.hits?.total?.value || 0);
          const pageSize = Math.max(entries.length, 1);
          const estimatedPages = totalHits > 0 ? Math.ceil(totalHits / pageSize) : 1;
          pagesTotal = Math.min(Math.max(estimatedPages, 1), maxPages);
        }

        if (entries.length === 0 && currentPage > 1) {
          pagesFetched = currentPage - 1;
          pagesTotal = currentPage - 1;
          break;
        }

        pagesFetched = currentPage;
        if (pagesFetched > pagesTotal) {
          pagesTotal = pagesFetched;
        }

        for (const entry of entries) {
          uniqueFiles.set(entry.url, entry);
        }

        emit("SCRAPE_PROGRESS", {
          message: `Fetched page ${currentPage}`,
          searchTerm,
          searchKey,
          totalHits,
          pagesFetched,
          pagesTotal,
          filesFound: uniqueFiles.size
        });

        if (entries.length === 0) {
          break;
        }
      }

      emit("SCRAPE_COMPLETE", {
        searchTerm,
        searchKey,
        totalHits,
        pagesFetched,
        pagesTotal,
        files: Array.from(uniqueFiles.values())
      });
    } catch (error) {
      emit("SCRAPE_ERROR", {
        message: error?.message || "Failed to scrape search pages."
      });
    } finally {
      activeRun = false;
    }
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== SOURCE) {
      return;
    }

    if (event.data.type === "START_SCRAPE") {
      scrapeAllPages(event.data.payload || {});
    }
  });
})();
