const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const express = require("express");
const { seedPlayerOnReload } = require("./seed-player.cjs");

// The saved player has only metadata and a NetEase id. Its stream is
// redirected to the synthetic WAV already indexed by this test profile.
async function checkHomePlayback({ web, evaluate, waitFor, load, audio, streamUrl, setRedirect }) {
  const service = express();
  service.use(require("cors")());
  service.get("/catalog", (_req, res) => res.json({
    sources: [{ id: "netease", name: "网易云音乐", enabled: true, capabilities: { searchModes: ["tracks"] } }],
  }));
  service.get("/starting", (_req, res) => res.status(503).end());
  service.use((_req, res) => res.json({ url: streamUrl, currentLevel: "lossless", availableLevels: ["lossless"] }));
  const server = service.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const hits = [];
  let transientAttempts = 0;
  setRedirect(url => {
    if (url.origin === origin) return;
    if (url.pathname === "/api/sources") return origin + "/catalog";
    if (url.pathname === "/api/providers/netease/tracks/7210/stream") {
      hits.push(url.pathname);
      return streamUrl;
    }
    if (url.pathname === "/api/providers/netease/tracks/7211/stream") {
      return ++transientAttempts === 1 ? origin + "/starting" : streamUrl;
    }
    if (url.pathname.startsWith("/api/providers/netease/")) return origin + "/metadata";
  });
  const button = "document.querySelector('.home-song-play')";
  const mouseClick = async () => {
    const point = await web.executeJavaScript(`(() => {
      const b = ${button}, r = b.getBoundingClientRect();
      return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
    })()`);
    web.sendInputEvent({ type: "mouseMove", ...point });
    web.sendInputEvent({ type: "mouseDown", button: "left", clickCount: 1, ...point });
    // Home refreshes its clock when the window gets focus. Trigger that
    // update while the pointer is down to catch SVG replacement between
    // mouseDown and mouseUp. DOM .click() skips that failure entirely.
    await web.executeJavaScript("window.dispatchEvent(new Event('focus'))");
    await web.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    web.sendInputEvent({ type: "mouseUp", button: "left", clickCount: 1, ...point });
  };
  try {
    const song = { id: "netease:7210", source: "netease", title: "First click", artist: "Fixture", duration: "00:30" };
    await seedPlayerOnReload(evaluate, {
      activeTrackId: song.id, activeTrackSnapshot: song, playQueueIds: [song.id], playQueueSnapshots: [song],
      volume: 30, qualityLevel: "lossless", playing: false,
    }, { outputMode: "system" });
    await load();
    // No programmatic user gesture, navigation, catalogue wait or prior click.
    for (let i = 0; i < 100; i++) {
      if (await web.executeJavaScript(`Boolean(${button}?.getClientRects().length)`)) break;
      await delay(20);
    }
    assert.equal(await web.executeJavaScript("document.querySelector('.home-song-info strong')?.textContent"), song.title);
    assert.equal(await web.executeJavaScript(`${audio}.getAttribute('src')`), null);
    await web.executeJavaScript("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
    await mouseClick();
    await waitFor(`${button}?.getAttribute('aria-label') === '暂停播放' && !${audio}.paused && ${audio}.currentTime > .25`);
    assert.ok(hits.length > 0, "First click must request the displayed song, not another playable item");
    assert.equal(await evaluate("document.querySelector('.home-song-info strong')?.textContent"), song.title);
    await mouseClick();
    await waitFor(`${button}?.getAttribute('aria-label') === '继续播放' && ${audio}.paused`);
    const paused = await evaluate(`${audio}.currentTime`);
    await mouseClick();
    await waitFor(`!${audio}.paused && ${audio}.currentTime > ${paused + .1}`);
    assert.equal(await evaluate("document.querySelector('.home-song-info strong')?.textContent"), song.title);
    assert.equal(await evaluate("window.ariaDesktop.nativeAudio.stateReads()"), 1,
      "Native playback state should be read once per mount even when the Home view refreshes");
    console.log("PASS first mouse click after cold NetEase restore, same song, pause and resume on Home");

    const retrySong = { ...song, id: "netease:7211", providerId: "7211", title: "Late service",
      currentLevel: "lossless", availableLevels: ["lossless"],
      streamUrl: "/api/providers/netease/tracks/7211/stream" };
    await seedPlayerOnReload(evaluate, {
      activeTrackId: retrySong.id, activeTrackSnapshot: retrySong,
      playQueueIds: [retrySong.id, song.id], playQueueSnapshots: [retrySong, song], volume: 30, qualityLevel: "lossless",
    }, { outputMode: "system" });
    await load();
    await waitFor("document.querySelector('.home-song-info strong')?.textContent === 'Late service'");
    // Allow catalogue hydration to finish so a quality change cannot cause
    // an accidental second load and mask a failed first media request.
    await delay(350);
    await mouseClick();
    await waitFor(`!${audio}.paused && ${audio}.currentTime > .15`);
    assert.equal(await evaluate("document.querySelector('.home-song-info strong')?.textContent"), retrySong.title);
    assert.equal(transientAttempts, 2);
    console.log("PASS transient startup failure retries the selected song once without skipping");
  } finally {
    setRedirect(undefined);
    server.close();
    server.closeAllConnections();
  }
}

module.exports = { checkHomePlayback };
