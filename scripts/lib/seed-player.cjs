// The player flushes pending queue changes on pagehide. Install our one-shot
// handler after its own so the departing window cannot overwrite the fixture.
async function seedPlayerOnReload(evaluate, player, settings) {
  const entries = {
    "aria-player-state": JSON.stringify(player),
    "aria-onboarding-complete": "1",
    ...(settings && { "aria-audio-settings": JSON.stringify(settings) }),
  };
  await evaluate(`window.addEventListener("pagehide", () => {
    for (const [key, value] of Object.entries(${JSON.stringify(entries)})) {
      localStorage.setItem(key, value);
    }
  }, { once: true })`);
}

module.exports = { seedPlayerOnReload };
