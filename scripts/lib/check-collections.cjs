const assert = require("node:assert/strict");

async function checkCollections({ window, load, evaluate, press, click, waitFor }) {
  // Exercise all seven actions, the source breakdown and the old 400-track
  // cutoff in one offline fixture. No network requests to real music services.
  await evaluate(`window.addEventListener("pagehide", () => {
    const tracks = Array.from({ length: 502 }, (_, i) => {
      const source = i < 397 ? "netease" : "youtube";
      return {
        id: source + ":" + i, artist: "Aria", title: "Test " + (i % 489), source,
        streamUrl: "/api/local-test/" + i, quality: "320K", duration: "03:00",
        cover: "#37685d", accent: "#126354", lyrics: [], waveform: []
      };
    });
    const playlist = {
      id: "local-playlist:test", name: "Super混合", kind: "super-mix", createdAt: 1, updatedAt: 2,
      trackIds: tracks.map(track => track.id),
      trackSnapshots: Object.fromEntries(tracks.map(track => [track.id, track])),
      superMix: { strategy: "shuffle", dedupe: true, dedupedCount: 13, syncedAt: Date.now(),
        manualTrackIds: [tracks[0].id],
        sources: ["netease", "youtube"].map(source => ({ source, playlistId: "1", name: "收藏 · " + source })) }
    };
    localStorage.setItem("aria-local-playlists-v1", JSON.stringify([playlist]));
  }, { once: true })`);
  await load();
  await press("歌单");
  await press("Super混合");
  await click(".app-view .playlist-shelf .playlist-tile:not(.home-recent-track)");
  await waitFor("document.querySelector('.mix-summary')?.innerText.includes('502 首可播放')");
  for (const [width, height] of [[1160, 720], [1480, 900]]) {
    window.setContentSize(width, height);
    await waitFor(`innerWidth === ${width} && innerHeight === ${height}`);
    const fits = await evaluate(`(() => {
      const root = document.querySelector(".super-mix-detail");
      const title = root.querySelector("h1");
      const actions = root.querySelector(".mix-actions");
      const summary = root.querySelector(".mix-summary");
      const header = root.querySelector(".aria-page-header");
      return title.scrollWidth <= title.clientWidth && title.clientHeight < 60 &&
        actions.children.length === 7 && actions.getBoundingClientRect().top >= summary.getBoundingClientRect().bottom &&
        summary.clientHeight <= 48 && header.scrollWidth <= header.clientWidth &&
        root.clientHeight - header.offsetHeight >= 260;
    })()`);
    assert.ok(fits, "Super mix should leave room for the track list at " + width);
  }
  await press("编辑来源");
  await waitFor("document.querySelector('dialog[open] .picker-shelf .playlist-art')");
  assert.equal(await evaluate("document.querySelectorAll('svg.lucide, select').length"), 0);
  await press("关闭 Super混合配置");
  await waitFor("!document.querySelector('dialog[open]')");
  console.log("PASS Super mix 502 tracks, header and nested picker");
}

module.exports = { checkCollections };
