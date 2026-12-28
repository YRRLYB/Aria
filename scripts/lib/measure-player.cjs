const { setTimeout: delay } = require("node:timers/promises");
const assert = require("node:assert/strict");

// The Electron tree excludes the separate API process and any native audio process.
// One fully occupied logical core for the entire interval counts as 100%.
async function measurePlayer({ web, evaluate, press, waitFor, calls, audio }) {
  const { app } = require("electron");
  const output = [];
  const fixed = value => Math.round(value * 100) / 100;
  const metrics = () => {
    const processes = app.getAppMetrics();
    return {
      at: performance.now(),
      cpu: new Map(processes.map(p => [p.pid, p.cpu.cumulativeCPUUsage])),
      memory: processes.reduce((n,p) => n + (p.memory.privateBytes ?? p.memory.workingSetSize), 0) / 1024,
      renderer: processes.find(p => p.pid === web.getOSProcessId())?.memory.privateBytes / 1024,
    };
  };
  async function sample(scene, playing) {
    await delay(900);
    calls.clear();
    const from = await evaluate(audio + ".currentTime");
    const before = metrics();
    const series = [];
    for (let i = 0; i < 6; i++) {
      await delay(600);
      series.push(metrics());
    }
    const after = series.at(-1);
    const elapsed = after.at - before.at;
    const cpuSeconds = [...after.cpu].reduce((n, [pid, seconds]) => n + (seconds - (before.cpu.get(pid) ?? seconds)), 0);
    assert.ok(Number.isFinite(cpuSeconds), "Electron CPU metrics unavailable");
    const end = await evaluate(audio + ".currentTime");
    assert.ok(playing ? end - from > 2.5 : end === from, "Unexpected playback in " + scene);
    const average = field => fixed(series.reduce((n, m) => n + m[field], 0) / series.length);
    output.push({
      scene, cpuPctCore: fixed(100000 * cpuSeconds / elapsed),
      memoryMiB: average("memory"), rendererMiB: average("renderer"),
      requests: [...calls.values()].reduce((n, count) => n + count, 0),
    });
  }
  // Stay at the fixed viewport regardless of monitor resolution.
  await evaluate("Object.defineProperty(document.documentElement, 'requestFullscreen', { value: undefined })");
  await press("现在播放");
  await waitFor("document.querySelector('.player-side-panel')");
  await sample("player", true);
  await press("打开沉浸视图");
  await waitFor("document.querySelector('.immersive-audio')");
  await sample("immersive", true);
  await press("关闭沉浸视图");
  await waitFor("!document.querySelector('.immersive-audio')");
  await press("主页");
  await waitFor("document.querySelector('.home-song-info')");
  await sample("home", true);
  web.send("aria:window-visibility", false);
  await sample("background", true);
  web.send("aria:window-visibility", true);
  await press("暂停播放");
  await waitFor(audio + ".paused");
  await sample("paused", false);
  console.log("PLAYER_METRICS " + JSON.stringify(output));
}
module.exports = { measurePlayer };
