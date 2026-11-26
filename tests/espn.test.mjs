import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchScoreboard, clearCache } from "../js/espn.js";

// ESPN's site API is namespaced by sport before league (football vs basketball), so a leg's
// league value must route to the right sport segment, not just append onto a fixed base.
test("fetchScoreboard routes basketball leagues to the basketball sport segment, football leagues to football", async () => {
  const calls = [];
  const fetchImpl = (requestUrl) => {
    calls.push(requestUrl);
    return Promise.resolve({ ok: true, json: async () => ({ events: [] }) });
  };
  await fetchScoreboard("mens-college-basketball", "2026-11-26", { fresh: true, fetchImpl });
  await fetchScoreboard("nfl", "2026-11-26", { fresh: true, fetchImpl });
  await fetchScoreboard("college-football", "2026-11-26", { fresh: true, fetchImpl });
  clearCache();

  assert.match(calls[0], /\/sports\/basketball\/mens-college-basketball\/scoreboard\?/);
  assert.match(calls[1], /\/sports\/football\/nfl\/scoreboard\?/);
  assert.match(calls[2], /\/sports\/football\/college-football\/scoreboard\?.*groups=80/);
});
