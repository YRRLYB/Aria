const assert = require("node:assert/strict");
const { setTimeout: delay } = require("node:timers/promises");

// Use actual Chromium hit testing. Calling .click() would miss a broken
// proximity target, the gap between shortcuts and a blocked mouse path.
async function checkFloatingNav({ web, evaluate, waitFor, press }) {
  const orb = "document.querySelector('.floating-nav-orb')";
  const expanded = `${orb}?.getAttribute('aria-expanded') === 'true'`;
  const nodes = "document.querySelectorAll('.floating-nav-node')";
  const move = async (x, y) => {
    web.sendInputEvent({ type: "mouseMove", x, y });
    // Hidden Electron windows coalesce moves. Request one compositor frame.
    await web.capturePage({ x: 0, y: 0, width: 8, height: 8 });
  };
  const click = async (x, y) => {
    const point = { button: "left", clickCount: 1, x, y };
    web.sendInputEvent({ type: "mouseDown", ...point });
    await delay(25);
    web.sendInputEvent({ type: "mouseUp", ...point });
  };
  const bounds = await evaluate(`${orb}.getBoundingClientRect().toJSON()`);
  assert.equal(bounds.width, 72);
  assert.equal(bounds.height, 72);
  assert.equal(bounds.left, 34);
  assert.equal(await evaluate("innerHeight") - bounds.bottom, 36);
  const x = bounds.x + 36, y = bounds.y + 36;
  await move(540, 240);
  await waitFor(`!(${expanded})`);
  assert.equal(await evaluate("document.querySelectorAll('.nav-wave-flow').length"), 0);
  assert.ok(await evaluate(`[...${nodes}].every(b => b.tabIndex < 0)`));
  await move(bounds.right + 5, y);
  await waitFor(expanded);
  await waitFor(`[...${nodes}].every(b => getComputedStyle(b).opacity === '1')`);
  assert.ok(await evaluate(`document.querySelectorAll('.nav-wave-flow').length === ${nodes}.length`));
  const target = "document.querySelector('.floating-nav-node[aria-label=歌手]')";
  const artist = await evaluate(`${target}.getBoundingClientRect().toJSON()`);
  await move(x + 35, y - 41);
  await move(artist.x + 24, artist.y + 24);
  await waitFor(`${target}.matches(':hover')`);
  await waitFor(`getComputedStyle(${target}.querySelector('.floating-nav-tooltip')).opacity === '1'`);
  await move(540, 240);
  await waitFor(`!(${expanded})`);
  assert.equal(await evaluate("document.querySelectorAll('.nav-wave-flow').length"), 0);
  await move(x, y);
  await click(x, y);
  await waitFor(expanded);
  await move(540, 240);
  await delay(300);
  assert.ok(await evaluate(expanded), "A quick click pins the expanded orb");
  await move(artist.x + 24, artist.y + 24);
  await click(artist.x + 24, artist.y + 24);
  await waitFor(`${target}?.getAttribute('aria-current') === 'page' && !(${expanded})`);
  await move(540, 240);
  await press("主页");
  await waitFor("document.querySelector('.home-collection')");
  console.log("PASS original orb proximity, staggered links, tooltip, delayed close, pin and page selection");
}

module.exports = { checkFloatingNav };
