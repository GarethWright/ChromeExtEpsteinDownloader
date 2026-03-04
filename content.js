(() => {
  const SOURCE = "epstein-downloader";

  const injected = document.createElement("script");
  injected.src = chrome.runtime.getURL("page-hook.js");
  injected.type = "text/javascript";
  injected.dataset.source = SOURCE;
  injected.onload = () => injected.remove();
  injected.onerror = () => injected.remove();
  (document.head || document.documentElement).appendChild(injected);

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type !== "START_SCRAPE") {
      return;
    }

    window.postMessage(
      {
        source: SOURCE,
        type: "START_SCRAPE",
        payload: message.payload || {}
      },
      "*"
    );

    sendResponse({ ok: true });
  });

  window.addEventListener("message", (event) => {
    if (event.source !== window || !event.data || event.data.source !== SOURCE) {
      return;
    }

    if (event.data.type === "SCRAPE_PROGRESS") {
      chrome.runtime.sendMessage({
        type: "SCRAPE_PROGRESS",
        payload: event.data.payload
      });
      return;
    }

    if (event.data.type === "SCRAPE_COMPLETE") {
      chrome.runtime.sendMessage({
        type: "SCRAPE_COMPLETE",
        payload: event.data.payload
      });
      return;
    }

    if (event.data.type === "SCRAPE_ERROR") {
      chrome.runtime.sendMessage({
        type: "SCRAPE_ERROR",
        payload: event.data.payload
      });
    }
  });
})();
