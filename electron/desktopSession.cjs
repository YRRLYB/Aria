// Keep the ephemeral credential out of the DOM, URLs, localStorage and
// third-party webviews. Only attach it to the fixed local API origin.
function attachDesktopSession(session, apiBase, secret, isDesktopWindow) {
  session.webRequest.onBeforeSendHeaders({ urls: ["http://127.0.0.1/*"] }, (request, next) => {
    const headers = request.requestHeaders;
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === "x-aria-desktop") delete headers[key];
    }
    const target = new URL(request.url);
    if (target.origin === apiBase && target.pathname.startsWith("/api/") &&
        request.webContentsId != null && isDesktopWindow(request.webContentsId)) {
      headers["X-Aria-Desktop"] = secret;
    }
    next({ requestHeaders: headers });
  });
}

function lockDesktopNavigation(webContents) {
  webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  webContents.on("will-navigate", event => event.preventDefault());
  webContents.on("will-redirect", event => event.preventDefault());
}

module.exports = { attachDesktopSession, lockDesktopNavigation };
