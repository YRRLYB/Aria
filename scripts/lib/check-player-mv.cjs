const assert = require("node:assert/strict");
const { once } = require("node:events");
const { setTimeout: delay } = require("node:timers/promises");
const path = require("node:path");
const express = require("express");
const { seedPlayerOnReload } = require("./seed-player.cjs");

// Only the remote metadata and CDN are fixtures. Chromium loads, decodes,
// seeks and switches the real video element against the production renderer.
async function checkPlayerMv({ window, evaluate, press, click, waitFor, load, audio, streamUrl, setRedirect }) {
  const app = express();
  const lookups = [];
  app.use(require("cors")());
  app.get("/:id/video-meta", async (req, res) => {
    const { id } = req.params;
    lookups.push(id);
    if (id === "slow") await delay(900);
    if (id === "missing") return res.status(404).json({ error: "未找到关联的 MV" });
    res.json({
      url: "/" + id + "/video", mode: "muxed", mimeType: "video/mp4",
      quality: (req.query.qn || 1080) + "P",
      availableQualities: [{ id: 1080, label: "1080P" }, { id: 720, label: "720P" }],
    });
  });
  // Synthetic solid-color frame, 18 seconds, silent AAC, 96x54 H.264.
  app.get("/:id/video", (_req, res) => res.sendFile(path.resolve(__dirname, "../fixtures/silent-mv.mp4")));
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  setRedirect(url => {
    const match = /^\/api\/sources\/(?:netease|qq)\/tracks(\/[^/]+\/video(?:-meta)?)$/.exec(url.pathname);
    if (match) return origin + match[1] + url.search;
  });
  try {
    // Old snapshots can lack both providerId and videoUrl.
    const tracks = ["netease:101", "qq:mid", "qq:slow", "netease:missing"].map(id => ({
      id, source: id.split(":")[0], title: id, artist: "Smoke", duration: "00:30", streamUrl,
      currentLevel: "hires", quality: "Hi-Res", sampleRate: 96000, bitrate: 4608000,
      availableLevels: ["standard", "higher", "exhigh", "lossless", "hires", "jymaster"],
    }));
    await seedPlayerOnReload(evaluate, {
      activeTrackId: tracks[0].id, activeTrackSnapshot: tracks[0], playQueueSnapshots: tracks,
      playQueueIds: tracks.map(track => track.id), volume: 50, qualityLevel: "hires",
    });
    await load();
    await press("现在播放");
    await waitFor("document.querySelectorAll('.player-quality-option').length === 6");
    for (const [width, height] of [[1160, 720], [1366, 768], [1160, 720]]) {
      window.setContentSize(width, height);
      await waitFor(`innerWidth === ${width} && innerHeight === ${height}`);
      await waitFor(`(() => {
        const panel = document.querySelector(".player-detail-panel");
        const group = document.querySelector(".player-quality-group");
        const row = [...group.children];
        const rect = group.getBoundingClientRect();
        return panel.scrollHeight <= panel.clientHeight && panel.scrollWidth <= panel.clientWidth &&
          rect.height > 0 && rect.bottom <= Math.min(innerHeight, panel.getBoundingClientRect().bottom) &&
          row.every(button => button.offsetTop === row[0].offsetTop && button.scrollWidth <= button.clientWidth);
      })()`);
    }
    assert.deepEqual(lookups, [], "Video lookup should only happen on request");
    console.log("PASS six visible audio-quality buttons without clipping or wrapping");
    const unobstructed = `[".player-signal", ".player-play-button", ".player-mv-toggle",
      ".player-volume-button", ".player-quality-option.is-active"].every(selector => {
        const button = document.querySelector(selector);
        const box = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
      })`;
    assert.ok(await evaluate(unobstructed), "Outgoing page blocks playback controls");
    await click(".player-signal");
    await waitFor("document.querySelector('#hifi-audit')");
    assert.ok(await evaluate(unobstructed), "HiFi panel should not cover playback controls");
    await press("开始检测");
    await waitFor("document.querySelector('#hifi-audit [role=status]')");
    const previousLayout = await evaluate("document.documentElement.dataset.ariaLayoutPlayer");
    for (const mode of ["theater", "compact", "mirrored", "vinyl", "classic"]) {
      await evaluate(`document.documentElement.dataset.ariaLayoutPlayer = ${JSON.stringify(mode)}`);
      assert.ok(await evaluate(unobstructed), `HiFi results should leave the ${mode} controls accessible`);
    }
    await evaluate(previousLayout ? `document.documentElement.dataset.ariaLayoutPlayer = ${JSON.stringify(previousLayout)}`
      : "delete document.documentElement.dataset.ariaLayoutPlayer");
    await press("收起信号链面板");
    await waitFor("!document.querySelector('#hifi-audit')");
    console.log("PASS hit testing after navigation and with the HiFi panel open");

    const video = "document.querySelector('video')";
    const playing = `${video}?.videoWidth === 96 && !${video}.paused && !${video}.muted && ${video}.currentTime > 0.1`;
    await press("播放官方 MV");
    await waitFor(playing);
    assert.ok(await evaluate(audio + ".paused"));
    assert.deepEqual(lookups, ["101"]);
    await evaluate(video + ".currentTime = 5");
    await waitFor(video + ".currentTime >= 5 && !" + video + ".seeking");
    await press("视频画质");
    await click('[role="option"]:last-child');
    await waitFor(`${video}?.src.includes("qn=720") && ${playing} && ${video}.currentTime >= 4.9`);
    await press("返回歌曲");
    await waitFor(`!${video} && !${audio}.paused && ${audio}.currentTime >= 4.9`);
    await press("下一首");
    await waitFor(`document.querySelector(".player-track-title")?.innerText === "qq:mid" && !${audio}.paused`);
    await press("播放官方 MV");
    await waitFor(playing);
    assert.ok(await evaluate(audio + ".paused"));
    await click(".aria-mv-dock .player-play-button");
    await waitFor(video + ".paused");
    await press("返回歌曲");
    await waitFor(`!${video} && ${audio}.paused`);
    console.log("PASS NetEase and QQ MV audio ownership, resolution switch, playing and paused returns");

    await press("下一首");
    await waitFor(`document.querySelector(".player-track-title")?.innerText === "qq:slow"`);
    await press("播放官方 MV");
    await waitFor("document.querySelector('.player-mv-toggle')?.getAttribute('aria-busy') === 'true'");
    await press("下一首");
    await waitFor(`document.querySelector(".player-track-title")?.innerText === "netease:missing"`);
    await press("播放官方 MV");
    await waitFor("document.body.innerText.includes('未找到关联的 MV')");
    await delay(1050);
    assert.ok(await evaluate(`!${video} && !${audio}.paused && document.querySelector(".player-track-title").innerText === "netease:missing"`));
    console.log("PASS stale and unavailable MVs leave the current song playing");
  } finally {
    setRedirect(undefined);
    server.close();
    server.closeAllConnections();
  }
}

module.exports = { checkPlayerMv };
