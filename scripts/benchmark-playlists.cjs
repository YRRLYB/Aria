// Measure the work of resolving many local playlists against the same library.
// Run in a fresh process so temporary allocations are comparable across builds.
const assert = require("node:assert/strict");
const { performance } = require("node:perf_hooks");
const { resolveLocalPlaylistTracks, indexPlaylistTracks } = require("../src/lib/playlistIndex.ts");
const tracks = Array.from({ length: 10000 }, (_, n) => ({
  id: "t" + n, title: "Local " + n, streamUrl: "/api/library/tracks/t" + n + "/stream",
}));
const lists = Array.from({ length: 100 }, (_, i) => ({
  trackIds: tracks.slice(100 * i, 100 * (i + 1)).map(t => t.id),
}));
function sample() {
  // Each sample represents a new immutable library revision.
  const library = tracks.slice();
  const start = performance.now();
  const index = indexPlaylistTracks(library);
  let count = 0;
  for (const list of lists) {
    const rows = resolveLocalPlaylistTracks(list, index);
    count += rows.length;
    assert.equal(rows[0].id, list.trackIds[0]);
  }
  assert.equal(count, tracks.length);
  return performance.now() - start;
}
sample();
const times = Array.from({ length: 7 }, sample).sort((a,b) => a-b);
console.log("PLAYLIST_METRICS " + JSON.stringify({
  tracks: tracks.length, playlists: lists.length, medianMs: +times[3].toFixed(2),
}));
