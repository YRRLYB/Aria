// Exercise the built renderer and API in an isolated Electron profile.
// npm run build:desktop && npm run test:smoke
const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");
const { spawn } = require("node:child_process");
const { setTimeout: delay } = require("node:timers/promises");
const root = path.resolve(__dirname, "..");

if (process.versions.electron) {
  const { app } = require("electron");
  app.setPath("userData", process.env.ARIA_SMOKE_PROFILE);
  app.commandLine.appendSwitch("mute-audio");
  app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
  // Allow Chromium to tear down the compositor and its media contexts before
  // the helper process exits. A forced exit races pending GPU commands.
  app.whenReady().then(runWindow).then(() => app.quit(), (error) => {
    console.error(error);
    app.exit(1);
  });
} else {
  run().catch((error) => { console.error(error); process.exitCode = 1; });
}

function createAlbum(dir) {
  fs.mkdirSync(dir);
  const benchmark = process.argv.includes("--benchmark");
  const rate = benchmark ? 44100 : 8000;
  const wav = Buffer.alloc(44 + rate * 2 * (benchmark ? 60 : 30));
  wav.write("RIFF"); wav.writeUInt32LE(wav.length - 8, 4); wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34); wav.write("data", 36); wav.writeUInt32LE(wav.length - 44, 40);
  if (benchmark) {
    // Reproducible, non-silent test noise exercises the live FFT while the
    // window's audio output stays muted. No external media is loaded.
    let state = 314159;
    for (let offset = 44; offset < wav.length; offset += 2) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      wav.writeInt16LE((state >>> 19) - 4096, offset);
    }
  }
  for (let n = 1; n <= 32; n++) {
    const file = path.join(dir, `小夜曲 ${String(n).padStart(2, "0")}.wav`);
    if (benchmark && n > 1) fs.linkSync(path.join(dir, "小夜曲 01.wav"), file);
    else fs.writeFileSync(file, wav);
  }
}

async function run() {
  const { verifyDesktopPlugins } = require("./lib/bundled-plugins.cjs");
  await verifyDesktopPlugins(path.join(root, "dist-plugins"));
  const scratch = fs.mkdtempSync(path.join(tmpdir(), "aria-player-smoke-"));
  const album = path.join(scratch, "试音专辑");
  const profile = path.join(scratch, "profile");
  const env = {
    ...process.env, ARIA_DATA_DIR: path.join(scratch, "data"), ARIA_PURE_CORE: "1",
    ARIA_REMOTE_ENABLED: "0", ARIA_PLUGIN_CATALOG_URL: "", ARIA_SMOKE_PROFILE: profile,
    ARIA_BUNDLED_PLUGINS_DIR: path.join(root, "dist-plugins"),
    ARIA_PLUGIN_KILLSWITCH_URL: "",
    ARIA_DESKTOP_SESSION: require("node:crypto").randomBytes(32).toString("hex"),
    ARIA_BENCHMARK_PLAYER: process.argv.includes("--benchmark") ? "1" : "0",
  };
  delete env.ELECTRON_RUN_AS_NODE;
  let api, renderer;
  try {
    fs.mkdirSync(profile);
    createAlbum(album);
    const listener = require("node:net").createServer().listen(0, "127.0.0.1");
    await once(listener, "listening");
    env.ARIA_API_PORT = String(listener.address().port);
    await new Promise((resolve) => listener.close(resolve));
    const base = `http://127.0.0.1:${env.ARIA_API_PORT}`;
    // Keep the picker and desktop bridge isolated from any running app.
    // A real native snapshot is a new object on every IPC response.
    fs.writeFileSync(path.join(profile, "picker.cjs"), `
      const { contextBridge, ipcRenderer } = require("electron");
      let attempt = 0;
      let stateReads = 0;
      contextBridge.exposeInMainWorld("ariaDesktop", {
        platform: process.platform,
        nativeAudio: {
          supported: true,
          isSupported: async () => true,
          getState: async () => {
            stateReads++;
            await new Promise(resolve => setTimeout(resolve, 15));
            return { active: false, ready: false, paused: true, trackId: null, position: 0 };
          },
          stateReads: () => stateReads,
        },
        onWindowVisibilityChange: callback => {
          const listener = (_event, visible) => callback(visible);
          ipcRenderer.on("aria:window-visibility", listener);
          return () => ipcRenderer.removeListener("aria:window-visibility", listener);
        },
        apiBase: ${JSON.stringify(base)},
        chooseMusicFolder: async () => (++attempt === 1 ? ${JSON.stringify(album + "-offline")} : ${JSON.stringify(album)}),
      });
    `);
    api = spawn(process.execPath, [path.join(root, "dist-server/index.cjs")], { env, cwd: scratch, stdio: "inherit", windowsHide: true });
    for (let i = 0; ; i++) {
      if (api.exitCode !== null || i >= 100) throw new Error("Smoke API failed to start");
      if (await fetch(base + "/api/health").then((r) => r.ok, () => false)) break;
      await delay(150);
    }
    for (const origin of ["https://untrusted.example", "null"]) {
      const response = await fetch(base + "/api/settings", { headers: { Origin: origin } });
      assert.equal(response.status, 403, "Reject browser requests outside the desktop session");
      assert.equal(response.headers.has("access-control-allow-origin"), false);
    }
    assert.equal((await fetch(base + "/api/health")).status, 200);
    console.log("PASS local API browser access policy");
    renderer = spawn(require("electron"), [__filename], {
      env, cwd: root, stdio: "inherit", windowsHide: true, timeout: 90000,
    });
    const [code] = await once(renderer, "exit");
    assert.equal(code, 0, "Electron smoke test failed");
  } finally {
    for (const child of [renderer, api]) {
      if (!child?.pid || child.exitCode !== null || child.signalCode !== null) continue;
      const exit = once(child, "exit");
      child.kill();
      await exit;
    }
    // Chromium helper processes can keep the Windows profile locked briefly
    // after the hidden test window exits. Allow asynchronous cleanup retries.
    await fs.promises.rm(scratch, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
  }
}

async function runWindow() {
  const { BrowserWindow } = require("electron");
  const window = new BrowserWindow({
    show: false, width: 1160, height: 720, useContentSize: true,
    webPreferences: {
      preload: path.join(process.env.ARIA_SMOKE_PROFILE, "picker.cjs"),
      contextIsolation: true, backgroundThrottling: false,
    },
  });
  const web = window.webContents;
  const { attachDesktopSession, lockDesktopNavigation } = require("../electron/desktopSession.cjs");
  lockDesktopNavigation(web);
  attachDesktopSession(web.session, "http://127.0.0.1:" + process.env.ARIA_API_PORT,
    process.env.ARIA_DESKTOP_SESSION, id => id === web.id);
  window.setIgnoreMouseEvents(true);
  web.on("console-message", (event) => {
    if (event.level === "error") console.error("Renderer:", event.message);
  });
  const evaluate = (expression) => web.executeJavaScript(expression, true);
  const calls = new Map();
  let fixtureRedirect;
  web.session.webRequest.onBeforeRequest((details, next) => {
    const url = new URL(details.url);
    if (url.protocol === "http:" || url.protocol === "https:") {
      if (url.hostname !== "127.0.0.1") return next({ cancel: true });
      calls.set(url.pathname, (calls.get(url.pathname) || 0) + 1);
      const redirectURL = fixtureRedirect?.(url);
      if (redirectURL) return next({ redirectURL });
    }
    next({});
  });
  async function waitFor(condition) {
    for (let i = 0; i < 100; i++) {
      if (await evaluate(`Boolean(${condition})`)) return;
      await delay(100);
    }
    const status = await evaluate(`(() => {
      const a = document.querySelector("audio");
      return { title: document.querySelector(".player-track-title")?.innerText,
        time: a?.currentTime, paused: a?.paused, error: a?.error?.message,
        ready: a?.readyState, visibility: document.visibilityState,
        page: document.body.innerText.slice(0, 350) };
    })()`);
    throw new Error(`Timed out waiting for ${condition} ${JSON.stringify(status)}`);
  }
  async function click(selector) {
    const target = `document.querySelector(${JSON.stringify(selector)})`;
    await waitFor(`${target}?.getClientRects().length && !${target}.disabled`);
    await evaluate(`${target}.click()`);
  }
  async function press(label) {
    const target = `Array.from(document.querySelectorAll('button')).find(b =>
      b.getClientRects().length && !b.disabled && !b.closest('[aria-hidden="true"]') &&
      (b.getAttribute('aria-label') || b.innerText.trim()) === ${JSON.stringify(label)})`;
    await waitFor(target);
    await evaluate(`${target}.click()`);
  }
  const load = () => window.loadFile(path.join(root, "dist", "index.html"));
  const audio = "document.querySelector('audio')";
  await load();
  await waitFor("document.querySelector('dialog[open] .music-sources')");
  await waitFor("document.activeElement.closest('dialog[open]')");
  await click("dialog[open] .music-sources button");
  await press("选择本地音乐文件夹");
  await waitFor("document.querySelector('dialog [role=alert]')?.innerText.includes('找不到')");
  await press("选择本地音乐文件夹");
  await waitFor("document.querySelector('dialog [role=status]')?.innerText.includes('32 首')");
  await press("打开本地音乐");
  await press("播放全部");
  await waitFor(`!${audio}.paused && ${audio}.currentTime > 0.1`);
  console.log("PASS onboarding, failed scan, retry and WAV playback");
  if (process.env.ARIA_BENCHMARK_PLAYER === "1") {
    return require("./lib/measure-player.cjs").measurePlayer({ web, evaluate, press, waitFor, calls, audio });
  }
  const scan = await evaluate(`(async () => {
    const endpoint = window.ariaDesktop.apiBase + "/api/library";
    const { roots } = await fetch(endpoint).then(r => r.json());
    const { jobId } = await fetch(endpoint + "/scan/start", {
      method: "POST", headers: {"content-type":"application/json"},
      body: JSON.stringify({folderPath: roots[0], compact: true}),
    }).then(r => r.json());
    for (let i = 0; i < 60; i++) {
      const status = await fetch(endpoint + "/scan/progress/" + jobId).then(r => r.json());
      if (status.status !== "running") return {
        count: status.scannedCount, first: status.firstTrackId === status.library?.tracks[0]?.id,
        total: status.library?.tracks.length, duplicate: "tracks" in status
      };
      await new Promise(r => setTimeout(r, 100));
    }
  })()`);
  assert.deepEqual(scan, { count: 32, first: true, total: 32, duplicate: false });
  console.log("PASS compact library refresh without duplicated track data");

  await press("曲目 32");
  await press("Hi-Res · 0");
  await waitFor("document.body.innerText.includes('当前音质筛选条件下没有匹配')");
  await press("全部 · 32");
  const libraryList = "document.querySelector('.app-view [data-track-context-row]')?.closest('.overflow-y-auto')";
  await waitFor(libraryList);
  await evaluate(`(${libraryList}).scrollTop = (${libraryList}).scrollHeight`);
  await waitFor(`(${libraryList}).innerText.includes("小夜曲 32")`);
  console.log("PASS filtering down to zero and scrolling the restored library");

  await press("现在播放");
  await waitFor("document.querySelector('.player-side-panel')");
  assert.ok(await evaluate("document.querySelector('.app-nav-scroll').scrollWidth <= document.querySelector('.app-nav-scroll').clientWidth"));
  await click(".player-side-panel button:nth-of-type(2)");
  const list = "document.querySelector('.player-side-panel [role=list]')";
  await waitFor(list);
  await evaluate(`${list}.parentElement.scrollTop = ${list}.scrollHeight`);
  await click(".player-side-panel [aria-posinset='32'] > button");
  await waitFor("document.querySelector('.player-track-title')?.innerText.includes('32')");
  await waitFor(`!${audio}.paused && ${audio}.currentTime > 0.1`);
  assert.ok(await evaluate(`${list}.children.length < 32`));
  assert.ok(await evaluate("document.querySelector('.player-quality').getBoundingClientRect().bottom <= innerHeight"));
  await press("打开沉浸视图");
  await waitFor("document.querySelector('.immersive-audio h1')?.innerText.includes('32')");
  await waitFor("document.querySelector('.immersive-audio .immersive-lyric-status')");
  const spectrum = "document.querySelector('.aria-immersive-stage-controls canvas.aria-immersive-spectrum')";
  await waitFor("document.querySelectorAll('.immersive-audio .player-play-button .aria-eq').length === 3");
  if (!await evaluate("matchMedia('(prefers-reduced-motion: reduce)').matches")) {
    assert.ok(await evaluate(`${spectrum}.clientWidth >= 280 && ${spectrum}.clientHeight >= 48`));
  }
  await click(".immersive-audio .player-play-button");
  await waitFor(`${audio}.paused && document.querySelector('.immersive-audio .player-play-button circle')`);
  await click(".immersive-audio .player-play-button");
  await waitFor(`!${audio}.paused && document.querySelector('.immersive-audio .aria-eq-3')`);
  assert.equal(await evaluate("document.querySelectorAll('.immersive-audio .player-controls').length"), 1);
  assert.ok(await evaluate("document.querySelector('.immersive-audio .player-controls').getBoundingClientRect().bottom <= innerHeight"));
  await press("关闭沉浸视图");
  await waitFor("!document.querySelector('.immersive-audio')");
  assert.ok(await evaluate(`!${audio}.paused`));
  console.log("PASS immersive playback without lyrics, transport layout and return to player");
  await press("暂停");
  const selected = await evaluate(`${audio}.src`);
  await load();
  // A restored, paused track intentionally defers setting src until play.
  await waitFor(`document.querySelector(".home-song-info")?.innerText.includes("32") && ${audio}.paused`);
  await waitFor("document.querySelectorAll('.home-recent-track').length === 2");
  assert.ok(await evaluate(`(() => {
    const panel = document.querySelector(".home-collection");
    const targets = panel?.querySelectorAll(".home-neighbour, .home-song-play, .home-recent-track");
    return panel && panel.scrollHeight <= panel.clientHeight && panel.scrollWidth <= panel.clientWidth &&
      !document.querySelector(".app-sidebar-nav") && targets.length >= 3 && [...targets].every(button => {
        const r = button.getBoundingClientRect();
        return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
  })()`), "The home collection stays on one screen with no left navigation");
  assert.ok(await evaluate(`(() => {
    const dock = document.querySelector('.floating-nav-dock');
    const mascot = document.querySelector('.home-inline-today .home-journal-portrait');
    const bars = document.querySelectorAll('.home-inline-today .home-activity-bar');
    if (!dock || !mascot || !bars.length) return false;
    const r = dock.getBoundingClientRect();
    return r.left <= 30 && r.bottom <= innerHeight && r.bottom >= innerHeight - 40;
  })()`), "The floating navigation stays at the lower-left and home activity is visible");
  await require("./lib/check-floating-nav.cjs").checkFloatingNav({ web, evaluate, waitFor, press });
  await press("经常听");
  await waitFor("document.querySelector('.home-recent-count')");
  await press("最近播放");
  await press("展开年度声迹");
  await waitFor("document.querySelector('dialog[open] .home-journal-today')");
  await press("关闭年度声迹");
  await waitFor("!document.querySelector('dialog[open] .home-journal-today')");
  const homePausedBefore = await evaluate(`${audio}.paused`);
  await click(".home-song-play");
  await waitFor(`${audio}.paused !== ${homePausedBefore}`);
  await click(".home-song-play");
  await waitFor(`${audio}.paused === ${homePausedBefore}`);
  if (await evaluate(`${audio}.paused`)) await click(".home-song-play");
  await waitFor(`!${audio}.paused && ${audio}.currentTime > 0.1`);
  await waitFor(`${audio}.src === ${JSON.stringify(selected)} && !${audio}.paused && ${audio}.currentTime > 0.1`);
  await click(".home-recent-track:nth-of-type(2)");
  await waitFor(`!${audio}.paused && ${audio}.src !== ${JSON.stringify(selected)} && ${audio}.currentTime > 0.1`);
  web.send("aria:window-visibility", false);
  await waitFor("document.querySelector('main').dataset.ambientActive === 'false'");
  const position = await evaluate(`${audio}.currentTime`);
  await delay(500);
  assert.ok(await evaluate(`!${audio}.paused && ${audio}.currentTime > ${position}`));
  const looping = "document.getAnimations().filter(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity)";
  assert.deepEqual(await evaluate(looping + ".map(a => a.animationName)"), [], "No looping animations in the background");
  web.send("aria:window-visibility", true);
  await waitFor("document.querySelector('main').dataset.ambientActive === 'true'");
  assert.ok(await evaluate(`!${audio}.paused`));
  console.log("PASS background playback without continuous UI animation");
  await press("暂停播放");
  console.log("PASS scrolling the queue, selecting track 32, reload and recent playback");

  await press("插件中心");
  await waitFor("document.querySelector('.aria-plugin-row')");
  await delay(350);
  calls.clear();
  await delay(750);
  for (const route of ["/api/sources", "/api/plugins/ui-themes"]) {
    assert.equal(calls.get(route) || 0, 0, `Idle request loop on ${route}`);
  }
  await evaluate(`Array.from(document.querySelectorAll('.aria-plugin-row'))
    .find(row => row.innerText.includes('哔哩哔哩')).querySelector('div.shrink-0 button').click()`);
  await waitFor("document.querySelector('[role=tablist][aria-label=插件中心分区]')?.innerText.includes('已安装 (1)')");
  await press("已安装 (1)");
  const toggle = "[aria-label='切换启用 哔哩哔哩']";
  await click(toggle);
  await waitFor(`document.querySelector("${toggle}")?.getAttribute("aria-checked") === "false"`);
  await waitFor("!document.querySelector('.aria-plugin-row button[disabled]')");
  await delay(300);
  assert.ok(calls.get("/api/sources") >= 2 && calls.get("/api/sources") <= 4, "Expected one refresh per plugin operation");
  console.log("PASS idle plugin center, bundled install, disable and source refresh");
  await require("./lib/check-player-mv.cjs").checkPlayerMv({
    window, evaluate, press, click, waitFor, load, audio, streamUrl: selected,
    setRedirect: handler => { fixtureRedirect = handler; },
  });
  await require("./lib/check-collections.cjs").checkCollections({ window, load, evaluate, press, click, waitFor });
  await require("./lib/check-home-playback.cjs").checkHomePlayback({
    web, evaluate, waitFor, load, audio, streamUrl: selected, setRedirect: handler => { fixtureRedirect = handler; },
  });
  // Wait for the last composited frame before closing the hidden window.
  // Release the page's media elements and GPU surfaces while Electron is alive.
  await evaluate("new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))");
  await window.loadURL("about:blank");
  await evaluate("new Promise(resolve => requestAnimationFrame(() => resolve(true)))");
}
