// Sibling modules are loaded with the same ?v= query as this file so a fresh deploy is never mixed with cached parts.
const q = new URL(import.meta.url).search;
const [{ findLegGame, clearCache, fetchScoreboard }, { whereToWatch, watchText, gameLink }, { chronological, groupLegs }, { gradeLeg, weekStatus, seasonRecord, describeLeg, gameState, byContributor, legOdds }, { breakdownRows, filterRows, contributors: peopleIn, personTotals, resultsByOdds, leagueRecords, ODDS_BANDS, bettingWar, cumulativeWarByWeek, marginLeaders, seasonMoney, fmtMoney, fmtNet, contributorColors, WAR_OTHER_COLOR }, { shadowQuote, shadowSeason, statsEligible }, { dateWindow, buildRows: buildSlateRows, filterRows: filterSlateRows, groupByDay: groupSlateByDay, leagueLabel }, { teamReportRows, conferenceReportRows, venueReportRows, collisionRows }] =
  await Promise.all([import(`./espn.js${q}`), import(`./watch.js${q}`), import(`./order.js${q}`), import(`./grade.js${q}`), import(`./breakdown.js${q}`), import(`./shadow.js${q}`), import(`./slate.js${q}`), import(`./reports.js${q}`)]);

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const RESULT_LABEL = {
  pending: "Pending", live_on_track: "Covering", live_off_track: "Not covering", live_push: "On the number",
  hit: "HIT", miss: "MISS", push: "PUSH", unknown: "No data",
};

let data = null;
let evaluated = []; // [{week, legs:[{leg, game, grade, error}], status, counts}]
let shadowData = null;
let shadowEvaluated = [];
let shadowError = null;
let conferenceNames = null; // data/conferences.json: FBS conferenceId -> name, for the division report card
let refreshTimer = null;
let slateRows = [];
let slateError = null;
let slateLoaded = false; // becomes true once the tab has been opened at least once
let slateFilter = { league: "all", query: "" };
const SLATE_WINDOW_DAYS = 6; // today through +5 days; covers a typical Thu-Tue slate
const frozen = new Map(); // week id -> evaluation once every leg is final (no need to refetch)

async function evaluateWeek(week) {
  const legs = await Promise.all(
    (week.legs ?? []).map(async (leg) => {
      const { game, error } = await findLegGame(leg);
      return { leg, game, grade: gradeLeg(leg, game), error };
    })
  );
  const { status, counts } = weekStatus(week, legs.map((l) => l.grade.result));
  return { week, legs, status, counts };
}

function fmtKickoff(iso) {
  if (!iso) return "";
  return new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function countdown(iso) {
  const ms = new Date(iso) - Date.now();
  if (Number.isNaN(ms)) return "";
  if (ms <= 0) return "starting…";
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${sec}s`;
  return `${m}m ${sec}s`;
}

function teamHtml(c, cls, picked) {
  const t = c.team;
  return `<div class="team ${cls}${picked ? " picked" : ""}">${cls === "away" && t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy">` : ""}<span class="name">${esc(t.displayName)}</span>${cls === "home" && t.logo ? `<img src="${esc(t.logo)}" alt="" loading="lazy">` : ""}</div>`;
}

function weatherText(w) {
  const temp = w.temperature != null ? `${w.temperature}°F` : "";
  const display = w.displayValue ?? "";
  return `🌤️ ${esc([display, temp].filter(Boolean).join(", "))}`;
}

function legHtml({ leg, game, grade, error }, week) {
  const label = grade.result === "live_push" && leg.type === "moneyline" ? "Tied" : (RESULT_LABEL[grade.result] ?? grade.result);
  const badge = `<span class="pill ${grade.result}">${label}${grade.margin != null && grade.result !== "pending" ? ` (${grade.margin > 0 ? "+" : ""}${grade.margin.toFixed(1).replace(/\.0$/, "")})` : ""}</span>`;
  const head = `<div class="leg-top"><span class="pick">${esc(describeLeg(leg))}${leg.by ? ` <span class="by">${esc(leg.by)}</span>` : ""}${legOdds(leg, week) ? ` <span class="odds">${esc(legOdds(leg, week))}</span>` : ""}</span>${badge}</div>`;
  if (!game) {
    return `<div class="leg unknown">${head}<div class="meta"><span class="error">Game not found for ${esc(leg.team)} on ${esc(leg.date)}${error ? " (ESPN unreachable?)" : ""}</span></div></div>`;
  }
  const ev = game.event;
  const comps = ev.competitions[0].competitors;
  const away = comps.find((c) => c.homeAway === "away") ?? comps[0];
  const home = comps.find((c) => c.homeAway === "home") ?? comps[1];
  const state = gameState(ev);
  const st = ev.status.type;
  let status = "";
  if (state === "scheduled") status = `Kickoff ${esc(fmtKickoff(ev.date))} · <span data-kickoff="${esc(ev.date)}">${esc(countdown(ev.date))}</span>`;
  else if (state === "live") status = `<span class="live-dot">● LIVE</span> ${esc(st.shortDetail || st.detail || "")}`;
  else status = esc(st.shortDetail || "Final");
  const watch = state === "final" ? "" : watchText(whereToWatch(ev));
  const link = gameLink(ev);
  const showScore = state !== "scheduled";
  return `<div class="leg ${grade.result}">${head}
    ${link ? `<a class="matchup" href="${esc(link)}" target="_blank" rel="noopener noreferrer" title="Open on ESPN">` : `<div class="matchup">`}
      ${teamHtml(away, "away", away === game.picked)}
      <div class="score">${showScore ? `${esc(away.score)} – ${esc(home.score)}` : "@"}</div>
      ${teamHtml(home, "home", home === game.picked)}
    ${link ? `</a>` : `</div>`}
    <div class="meta"><span>${status}${link ? ` · <a class="gc" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Gamecast ↗</a>` : ""}</span>${watch ? `<span class="watch">📺 ${esc(watch)}</span>` : ""}${leg.weather ? `<span>${weatherText(leg.weather)}</span>` : ""}</div>
    ${leg.note ? `<div class="meta"><span>${esc(leg.note)}</span></div>` : ""}
    ${leg.reasoning ? `<div class="reason"><span class="rk">Why</span>${esc(leg.reasoning)}</div>` : ""}
  </div>`;
}

function statsHtml(ev) {
  const c = ev.counts;
  const next = ev.legs
    .filter((l) => l.game && gameState(l.game.event) === "scheduled")
    .map((l) => l.game.event.date)
    .sort()[0];
  return `<div class="stats">
    <span><b>${c.hit}</b>/${c.total} hit</span>
    ${c.live ? `<span><b>${c.live}</b> live</span>` : ""}
    ${c.pending ? `<span><b>${c.pending}</b> pending</span>` : ""}
    ${c.push ? `<span><b>${c.push}</b> push</span>` : ""}
    ${c.miss ? `<span><b>${c.miss}</b> missed</span>` : ""}
    ${c.unknown ? `<span><b>${c.unknown}</b> unresolved</span>` : ""}
    ${next ? `<span>Next kickoff: <b>${esc(fmtKickoff(next))}</b> (<span data-kickoff="${esc(next)}">${esc(countdown(next))}</span>)</span>` : ""}
  </div>`;
}

function sectionsHtml(legs, week) {
  const g = groupLegs(legs);
  const sec = (key, title, items) =>
    items.length ? `<h3 class="sec ${key}">${title} <span class="muted">(${items.length})</span></h3><div class="legs">${items.map((l) => legHtml(l, week)).join("")}</div>` : "";
  return sec("live", "🔴 Live now", g.live) + sec("upcoming", "Upcoming", g.upcoming) + sec("final", "Final", g.final);
}

function contributorsHtml(ev) {
  const rows = byContributor(ev.legs.map((l) => ({ leg: l.leg, result: l.grade.result })));
  if (!rows.length) return "";
  const chip = (c) => {
    const cls = c.miss ? "miss" : c.hit === c.total ? "hit" : "";
    const parts = [c.hit && `${c.hit}✓`, c.miss && `${c.miss}✗`, c.push && `${c.push} push`, c.live && `${c.live} live`, c.pending && `${c.pending} pending`, c.unknown && `${c.unknown} ?`].filter(Boolean);
    return `<span class="chip ${cls}"><b>${esc(c.name)}</b> ${parts.join(" ")}</span>`;
  };
  return `<div class="contrib">${rows.map(chip).join("")}</div>`;
}

// ---- Breakdown tab: one table across every week ------------------------------

let breakdownWho = "all";
const MARGIN_TABS = [
  ["bestWins", "Best Wins"],
  ["worstLosses", "Worst Losses"],
  ["worstBeats", "Worst Beats"],
];
let marginTab = "bestWins";

function pill(result) {
  return `<span class="pill ${esc(result)}">${esc(RESULT_LABEL[result] ?? result)}</span>`;
}

function breakdownRowHtml(r) {
  return `<tr class="${esc(r.result)}">
    <td class="wk">${esc(r.week)}</td>
    <td>${r.by ? esc(r.by) : "—"}</td>
    <td class="pick-cell">${esc(r.pick)}${r.note ? `<span class="tiny">${esc(r.note)}</span>` : ""}</td>
    <td>${esc(r.type)}</td>
    <td class="num">${esc(r.spread)}</td>
    <td class="num"${r.oddsFull ? ` title="${esc(r.oddsFull)}"` : ""}>${esc(r.odds)}</td>
    <td>${pill(r.result)}</td>
    <td class="num ${esc(r.result)}">${esc(r.outcome)}</td>
  </tr>`;
}

function legTableHtml(rows) {
  return `<div class="table-wrap"><table class="bd">
    <thead><tr><th>Week</th><th>Who</th><th>Pick</th><th>Bet type</th><th class="num">Spread</th><th class="num">Odds</th><th>Result</th><th class="num">Won/lost by</th></tr></thead>
    <tbody>${rows.map(breakdownRowHtml).join("")}</tbody>
  </table></div>`;
}

function personTableHtml(rows) {
  const totals = personTotals(rows);
  if (!totals.length) return "";
  const body = totals.map((p) => {
    const settled = p.hit + p.miss;
    const pct = settled ? `${Math.round((p.hit / settled) * 100)}%` : "—";
    return `<tr><td class="wk">${esc(p.name)}</td><td class="num">${p.total}</td><td class="num hit">${p.hit}</td><td class="num miss">${p.miss}</td><td class="num">${p.push}</td><td class="num">${p.live + p.pending + p.unknown}</td><td class="num">${pct}</td><td class="num ${p.streakType === "W" ? "won" : p.streakType === "L" ? "lost" : ""}">${p.streak ? `${p.streakType}${p.streak}` : "—"}</td></tr>`;
  }).join("");
  return `<h3 class="bd">By person (all weeks)</h3><div class="table-wrap"><table class="bd">
    <thead><tr><th>Who</th><th class="num">Legs</th><th class="num">Hit</th><th class="num">Miss</th><th class="num">Push</th><th class="num">Open</th><th class="num">Hit rate</th><th class="num">Current streak</th></tr></thead>
    <tbody>${body}</tbody>
  </table></div><p class="muted">Current streak: consecutive graded legs, oldest to newest (W = wins, L = losses). Pushes and open legs do not change it.</p>`;
}

function oddsResultsTableHtml(rows) {
  const people = resultsByOdds(rows);
  if (!people.length) return "";
  const headers = ODDS_BANDS.map((label) => `<th class="num">${esc(label)}</th>`).join("");
  const body = people.map((person) => `<tr><td class="wk">${esc(person.name)}</td>${person.records.map((record) => `<td class="num">${record.wins || record.losses ? `${record.wins}-${record.losses}` : ""}</td>`).join("")}</tr>`).join("");
  return `<h3 class="bd">Results by odds</h3><div class="table-wrap"><table class="bd">
    <thead><tr><th>Who</th>${headers}</tr></thead>
    <tbody>${body}</tbody>
  </table></div><p class="muted">Records are wins-losses for settled legs only. Pushes and open legs are excluded; SGP legs without their own odds use the shared SGP price. Boundary odds count once: -200 in the first band, -150 in the second, -120 in the third, +100 in the fourth, +125 in the fifth, and +200 in the last.</p>`;
}

function leagueTableHtml(rows) {
  const { people, total } = leagueRecords(rows);
  if (!people.length) return "";
  const fmt = (record) => `${record.wins}-${record.losses}`;
  const body = people.map((person) => `<tr><td class="wk">${esc(person.name)}</td><td class="num">${fmt(person.nfl)}</td><td class="num">${fmt(person.cfb)}</td></tr>`).join("");
  const foot = `<tr><td class="wk">All</td><td class="num">${fmt(total.nfl)}</td><td class="num">${fmt(total.cfb)}</td></tr>`;
  return `<h3 class="bd">Win-loss by league</h3><div class="table-wrap"><table class="bd">
    <thead><tr><th>Who</th><th class="num">NFL</th><th class="num">CFB</th></tr></thead>
    <tbody>${body}${foot}</tbody>
  </table></div><p class="muted">Records cover settled legs only, split by league. Pushes, open legs, and legs with no attributed bettor (Week 2 Reload) are excluded. The All row combines everyone.</p>`;
}

function teamReportHtml(rows) {
  const teams = teamReportRows(rows);
  if (!teams.length) return "";
  const body = teams.map((t) => {
    const who = t.people.map(([name, n]) => `${esc(name)}${n > 1 ? ` (${n})` : ""}`).join(", ");
    return `<tr><td class="wk">${esc(t.name)}</td><td>${t.league === "nfl" ? "NFL" : "CFB"}</td><td class="num">${t.total}</td><td class="num">${t.hit}-${t.miss}${t.push ? `-${t.push}` : ""}</td><td class="num ${t.netUnits > 0 ? "won" : t.netUnits < 0 ? "lost" : ""}">${t.netUnits > 0 ? "+" : ""}${t.netUnits.toFixed(2)}</td><td class="pick-cell">${who}</td></tr>`;
  }).join("");
  return `<details class="every-leg"><summary>Team report card (${teams.length} teams)</summary>
    <div class="table-wrap"><table class="bd">
      <thead><tr><th>Team</th><th>League</th><th class="num">Picked</th><th class="num">Record</th><th class="num">Net units</th><th>By</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <p class="muted">One row per team picked on a side (spread, moneyline or team total - a game total isn't "picking a team"). Merged by ESPN's resolved team id when available, otherwise by the typed name, so a team never splits across two rows for a spelling difference. Sorted by times picked.</p>
  </details>`;
}

function divisionReportHtml(rows, conferenceNames) {
  if (!conferenceNames) return "";
  const { conferences, unresolved } = conferenceReportRows(rows, conferenceNames);
  if (!conferences.length) return "";
  const body = conferences.map((c) =>
    `<tr><td class="wk">${esc(c.name)}</td><td class="num">${c.total}</td><td class="num">${c.hit}-${c.miss}${c.push ? `-${c.push}` : ""}</td><td class="num ${c.netUnits > 0 ? "won" : c.netUnits < 0 ? "lost" : ""}">${c.netUnits > 0 ? "+" : ""}${c.netUnits.toFixed(2)}</td></tr>`
  ).join("");
  return `<h3 class="bd">Division report card (CFB)</h3><div class="table-wrap"><table class="bd">
    <thead><tr><th>Conference</th><th class="num">Picks</th><th class="num">Record</th><th class="num">Net units</th></tr></thead>
    <tbody>${body}</tbody>
  </table></div><p class="muted">CFB legs only, split by the picked team's conference.${unresolved ? ` ${unresolved} CFB leg${unresolved === 1 ? "" : "s"} ESPN never resolved to a team (e.g. an FCS opponent) ${unresolved === 1 ? "isn't" : "aren't"} counted here.` : ""}</p>`;
}

function venueSplitTableHtml(title, rows) {
  if (!rows.length) return "";
  const body = rows.map((r) =>
    `<tr><td class="wk">${esc(r.name)}</td><td class="num">${r.total}</td><td class="num">${r.hit}-${r.miss}${r.push ? `-${r.push}` : ""}</td><td class="num ${r.netUnits > 0 ? "won" : r.netUnits < 0 ? "lost" : ""}">${r.netUnits > 0 ? "+" : ""}${r.netUnits.toFixed(2)}</td></tr>`
  ).join("");
  return `<div class="table-wrap"><table class="bd"><thead><tr><th>${esc(title)}</th><th class="num">Legs</th><th class="num">Record</th><th class="num">Net units</th></tr></thead><tbody>${body}</tbody></table></div>`;
}

function venueReportHtml(rows) {
  const { surface, site, conferenceGame, missing } = venueReportRows(rows);
  if (!surface.length && !site.length && !conferenceGame.length) return "";
  return `<h3 class="bd">Venue and surface splits</h3>
    <div class="venue-splits">
      ${venueSplitTableHtml("Surface", surface)}
      ${venueSplitTableHtml("Site", site)}
      ${venueSplitTableHtml("CFB conference game", conferenceGame)}
    </div>
    <p class="muted">Backfilled by <code>scripts/capture-venue.mjs</code> from ESPN's per-game data - retained indefinitely, unlike weather.${missing ? ` ${missing} leg${missing === 1 ? "" : "s"} ${missing === 1 ? "has" : "have"} no venue data yet (not yet backfilled, or ESPN never resolved the game) and ${missing === 1 ? "is" : "are"} excluded here.` : ""}</p>`;
}

function bettingWarTableHtml(rows) {
  const people = bettingWar(rows).sort((a, b) => b.delta - a.delta || a.name.localeCompare(b.name));
  if (!people.length) return "";
  const body = people.map((person) => `<tr><td class="wk">${esc(person.name)}</td><td class="num">${person.expected.toFixed(2)}</td><td class="num">${person.earned.toFixed(2)}</td><td class="num ${person.delta > 0 ? "won" : person.delta < 0 ? "lost" : ""}">${person.delta > 0 ? "+" : ""}${person.delta.toFixed(2)}</td><td class="num ${person.netUnits > 0 ? "won" : person.netUnits < 0 ? "lost" : ""}">${person.netUnits > 0 ? "+" : ""}${person.netUnits.toFixed(2)}</td><td class="num ${person.ugpb > 0 ? "won" : person.ugpb < 0 ? "lost" : ""}">${person.ugpb > 0 ? "+" : ""}${person.ugpb.toFixed(2)}</td></tr>`).join("");
  return `<h3 class="bd">Betting War</h3><div class="table-wrap"><table class="bd">
    <thead><tr><th>Who</th><th class="num">Expected Value</th><th class="num">Earned Value</th><th class="num" aria-sort="descending">Delta EV</th><th class="num">Net Units</th><th class="num">UGpB</th></tr></thead>
    <tbody>${body}</tbody>
  </table></div><p class="muted">Expected Value sums (1 ÷ decimal odds) × (decimal odds − 1) for every settled, priced leg — the implied winnings the odds promise. Earned Value is gross winnings only: decimal odds − 1 for wins, zero for losses and pushes. Delta EV = Earned Value − Expected Value. Open/pending/live legs don't count toward Expected, Earned, or Delta EV until they settle. Net Units is the net result instead: it adds decimal odds − 1 for wins and subtracts 1 for losses, even when the price wasn't recorded. UGpB (units gained per bet) = Net Units ÷ number of bets placed. SGP legs use their own odds when listed, otherwise the shared price.</p>`;
}

// A re-bet ticket (Week 4.5, Week 5.5) merges into its parent week's point on the chart; its
// duplicate legs are already skipped by bettingWar via excludeFromStats, so only its new legs
// (e.g. Portland State, the ND spread/CJ Carr props) add to the parent week's Delta EV here.
const WAR_WEEK_MERGE = {
  "2026-w4-5": { id: "2026-w4", label: "Week 4", weekOf: "2026-10-09" },
  "2026-w5-5": { id: "2026-w5", label: "Week 5", weekOf: "2026-10-16" },
};
function mergeDuplicateWeeks(rows) {
  return rows.map((row) => {
    const merge = WAR_WEEK_MERGE[row.weekId];
    return merge ? { ...row, weekId: merge.id, week: merge.label, weekOf: merge.weekOf } : row;
  });
}

function warByWeekHtml(rows, allNames) {
  const { people, weeks } = cumulativeWarByWeek(mergeDuplicateWeeks(rows));
  if (!people.length || !weeks.length) return "";
  const colorOf = contributorColors(allNames?.length ? allNames : people);
  const left = 48, top = 25, plotHeight = 220, groupWidth = 100, labelGutter = 92;
  const width = left + weeks.length * groupWidth + labelGutter, height = top + plotHeight + 42;
  const baseline = top + plotHeight / 2;
  const values = weeks.flatMap((week) => week.values);
  const bound = Math.max(1, Math.ceil(Math.max(0, ...values.map(Math.abs))));
  const y = (value) => baseline - value * plotHeight / (2 * bound);
  const ticks = [-bound, -bound / 2, 0, bound / 2, bound].map((value) => {
    const yy = y(value);
    return `<line x1="${left}" y1="${yy}" x2="${width - labelGutter + 12}" y2="${yy}" class="war-grid${value === 0 ? " zero" : ""}"/><text x="${left - 8}" y="${yy + 4}" text-anchor="end" class="war-axis">${value > 0 ? "+" : ""}${Number(value.toFixed(1))}</text>`;
  }).join("");
  const weekLabels = weeks.map((week, i) => `<text x="${left + (i + 0.5) * groupWidth}" y="${height - 13}" text-anchor="middle" class="war-axis week">${esc(week.label)}</text>`).join("");
  const lines = people.map((name, j) => {
    const color = colorOf.get(name) ?? WAR_OTHER_COLOR;
    const points = weeks.map((week, i) => ({
      x: left + (i + 0.5) * groupWidth,
      y: y(week.values[j]),
      value: week.values[j],
      week: week.label,
    }));
    const path = points.map((point, i) => `${i ? "L" : "M"}${point.x} ${point.y}`).join(" ");
    const markers = points.map((point) => {
      const label = `${point.week} · ${name}: ${point.value > 0 ? "+" : ""}${point.value.toFixed(2)} cumulative delta EV`;
      return `<circle cx="${point.x}" cy="${point.y}" r="4" fill="${color}" stroke="#0d1117" stroke-width="1.5" tabindex="0" aria-label="${esc(label)}"><title>${esc(label)}</title></circle>`;
    }).join("");
    const last = points[points.length - 1];
    const directLabel = `<text x="${last.x + 8}" y="${last.y + 4}" class="war-direct-label" fill="${color}">${esc(name)}</text>`;
    return `<path d="${path}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>${markers}${directLabel}`;
  }).join("");
  const legend = people.map((name) => `<span><i style="background:${colorOf.get(name) ?? WAR_OTHER_COLOR}"></i>${esc(name)}</span>`).join("");
  const tableRows = weeks.filter((w) => w.id !== "war-start").map((week) =>
    `<tr><td class="wk">${esc(week.label)}</td>${people.map((name, j) => {
      const v = week.values[j];
      return `<td class="num ${v > 0 ? "won" : v < 0 ? "lost" : ""}">${v > 0 ? "+" : ""}${v.toFixed(2)}</td>`;
    }).join("")}</tr>`
  ).join("");
  const table = `<details class="war-table-toggle"><summary>View as table</summary><div class="table-wrap"><table class="bd"><thead><tr><th>Week</th>${people.map((n) => `<th class="num">${esc(n)}</th>`).join("")}</tr></thead><tbody>${tableRows}</tbody></table></div></details>`;
  return `<h3 class="bd">WAR by week</h3><div class="war-chart-wrap"><svg class="war-chart" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="group" aria-label="Cumulative Delta EV through each week for each person">${ticks}${weekLabels}${lines}</svg></div><div class="war-legend">${legend}</div><p class="muted">Each point sums that person's Delta EV through that week, using the Betting War calculation. Weeks without a bet carry the prior total forward. Hover or focus a point for its value. Colors are fixed per person (alphabetical palette assignment), not by current ranking.</p>${table}`;
}

function marginTablesHtml(rows) {
  const rankings = marginLeaders(rows);
  const tabs = MARGIN_TABS.map(([id, title]) => `<button type="button" id="margin-tab-${id}" class="tab${marginTab === id ? " on" : ""}" role="tab" aria-controls="margin-panel-${id}" aria-selected="${marginTab === id}" tabindex="${marginTab === id ? 0 : -1}" data-margin-tab="${id}">${title}</button>`).join("");
  const panels = MARGIN_TABS.map(([id, title]) => {
    const ranked = rankings[id];
    const body = ranked.map((row) => `<tr><td class="wk">${esc(row.week)}</td><td>${esc(row.by || "Unassigned")}</td><td>${esc(row.bet)} (${esc(row.odds)})</td><td class="num ${row.margin > 0 ? "won" : "lost"}">${row.margin > 0 ? "+" : ""}${Number(row.margin.toFixed(1))}</td></tr>`).join("");
    return `<div id="margin-panel-${id}" role="tabpanel" aria-labelledby="margin-tab-${id}"${marginTab === id ? "" : " hidden"}><div class="table-wrap"><table class="bd"><thead><tr><th>Week</th><th>Who</th><th>Bet</th><th class="num">Margin (pts)</th></tr></thead><tbody>${body || '<tr><td colspan="4">No graded bets with a point margin yet.</td></tr>'}</tbody></table></div></div>`;
  }).join("");
  return `<section class="margin-rankings" aria-label="Bet margin rankings"><div class="margin-tabs" role="tablist" aria-label="Bet margin rankings">${tabs}</div>${panels}</section>`;
}

function moneyTableHtml(season) {
  const rows = season.weeks.map((w) => `<tr><td class="wk">${esc(w.label)}</td><td class="num">${esc(fmtMoney(w.stake))}</td><td class="num">${esc(fmtMoney(w.returned))}</td><td class="num ${w.net > 0 ? "won" : w.net < 0 ? "lost" : ""}">${esc(fmtNet(w.net))}</td></tr>`).join("");
  return `<h3 class="bd">Per week</h3><div class="table-wrap"><table class="bd">
    <thead><tr><th>Week</th><th class="num">Staked</th><th class="num">Returned</th><th class="num">Net</th></tr></thead>
    <tbody>${rows}<tr><td class="wk">Season</td><td class="num">${esc(fmtMoney(season.stake))}</td><td class="num">${esc(fmtMoney(season.returned))}</td><td class="num ${season.net > 0 ? "won" : season.net < 0 ? "lost" : ""}">${esc(fmtNet(season.net))}</td></tr></tbody>
  </table></div>`;
}

function breakdownHtml(everyLegOpen = false) {
  const all = breakdownRows(evaluated);
  if (!all.length) return `<p class="muted">No legs recorded yet. Add a week to <code>data/parlays.json</code>.</p>`;
  // Shadow Book picks count toward every stats table (WAR, records, margins) so MitsNemo's
  // performance is comparable to the group's, but never toward the real money total or the
  // raw every-leg list below, which stay scoped to the group's actual slips.
  const statsRows = [...all, ...breakdownRows(statsEligible(shadowEvaluated))];
  // MitsNemo only shows up in By Person, Results by Odds, and Betting War; League Records, Margin
  // Rankings, and WAR by Week stay human-only.
  const humanRows = statsRows.filter((r) => r.by !== "MitsNemo");
  const people = peopleIn(all);
  const chips = ["all", ...people]
    .map((who) => `<button class="chip${breakdownWho === who ? " on" : ""}" data-by="${esc(who)}">${esc(who === "all" ? "All" : who)}</button>`)
    .join("");
  const shown = filterRows(all, breakdownWho).filter((r) => !r.excludeFromStats);
  const rows = shown.length ? legTableHtml(shown) : `<p class="muted">No legs for ${esc(breakdownWho)}.</p>`;
  return `<div class="bd-head">
      <div class="bd-filters" role="group" aria-label="Filter by who picked it">${chips}</div>
    </div>
    <div class="money-line">Season: staked <b>${esc(fmtMoney(seasonMoney(evaluated).stake))}</b> · returned <b>${esc(fmtMoney(seasonMoney(evaluated).returned))}</b> · net <b class="${seasonMoney(evaluated).net > 0 ? "up" : seasonMoney(evaluated).net < 0 ? "down" : ""}">${esc(fmtNet(seasonMoney(evaluated).net))}</b></div>
    <details id="every-leg-details" class="every-leg"${everyLegOpen ? " open" : ""}>
      <summary>Every leg${breakdownWho === "all" ? "" : ` · ${esc(breakdownWho)}`} (${shown.length})</summary>
      ${rows}
    </details>
    ${personTableHtml(statsRows)}
    ${oddsResultsTableHtml(statsRows)}
    ${bettingWarTableHtml(statsRows)}
    ${warByWeekHtml(humanRows, people)}
    ${leagueTableHtml(humanRows)}
    ${teamReportHtml(humanRows)}
    ${divisionReportHtml(humanRows, conferenceNames)}
    ${venueReportHtml(humanRows)}
    ${marginTablesHtml(humanRows)}
    ${moneyTableHtml(seasonMoney(evaluated))}`;
}

function renderBreakdown(resetEveryLeg = false) {
  const el = $("breakdown");
  if (el) el.innerHTML = breakdownHtml(!resetEveryLeg && $("every-leg-details")?.open === true);
}

function selectMarginTab(id, focus = false) {
  if (!MARGIN_TABS.some(([tabId]) => tabId === id)) return;
  marginTab = id;
  for (const [tabId] of MARGIN_TABS) {
    const tab = $(`margin-tab-${tabId}`);
    const panel = $(`margin-panel-${tabId}`);
    if (!tab || !panel) continue;
    const selected = tabId === id;
    tab.classList.toggle("on", selected);
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    panel.hidden = !selected;
    if (selected && focus) tab.focus();
  }
}

function showTab(name) {
  const target = ["parlays", "breakdown", "shadow", "slate"].includes(name) ? name : "parlays";
  document.querySelectorAll("#tabs .tab").forEach((b) => {
    const on = b.dataset.tab === target;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", String(on));
  });
  $("view-parlays").hidden = target !== "parlays";
  $("view-breakdown").hidden = target !== "breakdown";
  $("view-shadow").hidden = target !== "shadow";
  $("view-slate").hidden = target !== "slate";
  if (target === "breakdown") renderBreakdown(true);
  if (target === "slate" && !slateLoaded) loadSlate();
  tick();
}

function setupTabs() {
  $("tabs").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-tab]");
    if (btn) showTab(btn.dataset.tab);
  });
  $("breakdown").addEventListener("click", (e) => {
    const marginButton = e.target.closest("[data-margin-tab]");
    if (marginButton) {
      selectMarginTab(marginButton.dataset.marginTab);
      return;
    }
    const chip = e.target.closest("[data-by]");
    if (!chip) return;
    breakdownWho = chip.dataset.by;
    renderBreakdown();
  });
  $("breakdown").addEventListener("keydown", (e) => {
    const tab = e.target.closest("[data-margin-tab]");
    if (!tab) return;
    const index = MARGIN_TABS.findIndex(([id]) => id === tab.dataset.marginTab);
    const next = e.key === "ArrowRight" ? (index + 1) % MARGIN_TABS.length
      : e.key === "ArrowLeft" ? (index + MARGIN_TABS.length - 1) % MARGIN_TABS.length
      : e.key === "Home" ? 0 : e.key === "End" ? MARGIN_TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    selectMarginTab(MARGIN_TABS[next][0], true);
  });
  showTab(location.hash === "#breakdown" ? "breakdown" : location.hash === "#shadow" ? "shadow" : location.hash === "#slate" ? "slate" : "parlays");
}

function shadowWeekHtml(ev, openWeekIds) {
  const w = ev.week;
  const quote = shadowQuote(w);
  const settled = ev.status === "WON" ? shadowQuote(w, ev.legs.map((l) => l.grade.result)).return
    : ev.status === "VOID" ? Number(w.stake) : ev.status === "BUSTED" ? 0 : null;
  const captured = w.capturedAt ? new Date(w.capturedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "unknown";
  // Default open on first render; a user's collapse/expand choice is preserved across refreshes via openWeekIds.
  const open = openWeekIds?.has(w.id) ? openWeekIds.get(w.id) : true;
  return `<article class="parlay shadow-card">
    <div class="parlay-head"><div><h2>${esc(w.label)}</h2><p class="muted">${esc(w.oddsSource || "ESPN")} lines captured ${esc(captured)} · locked at selection${w.author ? ` · ${esc(w.author)}'s slip` : ""}${w.excludeFromStats ? " · not counted in Breakdown stats" : ""}</p></div><span class="pill ${ev.status}">${ev.status}</span></div>
    <div class="shadow-numbers"><span>Virtual stake <b>${esc(fmtMoney(quote.stake))}</b></span><span>Combined odds <b>×${quote.multiplier.toFixed(1)}</b></span><span>${settled == null ? "Projected return" : "Actual return"} <b>${esc(fmtMoney(settled ?? quote.return))}</b></span></div>
    ${statsHtml(ev)}
    <details class="legs-toggle" data-week-id="${esc(w.id)}"${open ? " open" : ""}>
      <summary>Bets (${ev.legs.length})</summary>
      ${sectionsHtml(ev.legs, w)}
    </details>
  </article>`;
}

const RELATION_LABEL = { agree: "Agreed", fade: "Faded", "different market": "Different market" };

function collisionLogHtml() {
  const collisions = collisionRows(breakdownRows(evaluated), breakdownRows(shadowEvaluated));
  if (!collisions.length) return "";
  const body = collisions.map((c) => `<tr>
      <td class="wk">${esc(c.real.week)}</td>
      <td><b>${esc(c.real.by)}</b>: ${esc(c.real.bet)} <span class="pill ${c.real.result}">${esc(RESULT_LABEL[c.real.result] ?? c.real.result)}</span></td>
      <td>${esc(c.shadow.bet)} <span class="pill ${c.shadow.result}">${esc(RESULT_LABEL[c.shadow.result] ?? c.shadow.result)}</span>${c.shadow.reasoning ? `<div class="reason"><span class="rk">Why</span>${esc(c.shadow.reasoning)}</div>` : ""}</td>
      <td><span class="pill ${c.relation === "agree" ? "hit" : c.relation === "fade" ? "miss" : "pending"}">${esc(RELATION_LABEL[c.relation])}</span></td>
    </tr>`).join("");
  return `<details class="every-leg"><summary>Collision log (${collisions.length}) — Shadow Book picks that landed on the same game as a real leg</summary>
    <div class="table-wrap"><table class="bd">
      <thead><tr><th>Week</th><th>Real leg</th><th>Shadow pick</th><th>Relation</th></tr></thead>
      <tbody>${body}</tbody>
    </table></div>
    <p class="muted">Every (shadow pick, real leg) pair on the same ESPN event. "Agreed" and "Faded" compare the same kind of bet (both team-side, or both a total); anything else — e.g. a spread against a total — is marked "Different market" since the two aren't a clean head-to-head. This is a list, not a win rate: most games have no shadow pick at all, or no real leg.</p>
  </details>`;
}

function renderShadow() {
  const el = $("shadow");
  if (shadowError) {
    el.innerHTML = `<p class="error">Could not load Shadow Book: ${esc(shadowError.message)}</p>`;
    return;
  }
  if (!shadowData?.weeks?.length) {
    el.innerHTML = `<p class="muted">No Shadow Book parlay recorded yet.</p>`;
    return;
  }
  const record = seasonRecord(shadowEvaluated.map((ev) => ev.status));
  const money = shadowSeason(shadowEvaluated);
  const openWeekIds = new Map(
    [...el.querySelectorAll("details.legs-toggle")].map((d) => [d.dataset.weekId, d.open])
  );
  el.innerHTML = `<div class="shadow-intro"><h2>Shadow Book</h2><p>A separate, hypothetical NFL + CFB parlay each week, picked by MitsNemo, plus any slip a member uploads. Prices are locked when recorded and no wager is placed, so the stake and return here never touch the group's season money. Slates MitsNemo picks count toward MitsNemo's record in the Breakdown tab's WAR and stats tables, same as everyone else's picks. Uploaded slips are marked on their card and are excluded from every other page's stats.</p>
    <p class="record">Record: <b>${record.won}</b> won · <b>${record.lost}</b> busted${record.open ? ` · <b>${record.open}</b> open` : ""} · Settled virtual net <b>${esc(fmtNet(money.net))}</b></p></div>
    ${collisionLogHtml()}
    ${shadowEvaluated.map((ev) => shadowWeekHtml(ev, openWeekIds)).join("")}`;
}

function parlayHtml(ev) {
  const w = ev.week;
  const money = [w.stake && `Stake ${esc(w.stake)}`, w.payout && `To win ${esc(w.payout)}`, w.boost && esc(w.boost), w.returned && `Returned ${esc(w.returned)}`].filter(Boolean).join(" · ");
  return `<article class="parlay">
    <div class="parlay-head"><div><h2>${esc(w.label)}</h2>${money ? `<div class="muted">${money}</div>` : ""}${w.note ? `<div class="muted">${esc(w.note)}</div>` : ""}</div><span class="pill ${ev.status}">${ev.status}</span></div>
    ${w.example ? `<div class="banner">Example data – edit <code>data/parlays.json</code> to enter the real parlay.</div>` : ""}
    ${statsHtml(ev)}
    ${contributorsHtml(ev)}
    ${sectionsHtml(ev.legs, ev.week)}
  </article>`;
}

function historyHtml(ev) {
  return `<details class="hist-week"><summary><span>${esc(ev.week.label)}</span><span class="pill ${ev.status}">${ev.status}</span></summary>
    ${ev.week.note ? `<p class="muted pad">${esc(ev.week.note)}</p>` : ""}${contributorsHtml(ev)}
    ${ev.legs.length ? `<div class="legs">${chronological(ev.legs).map((l) => legHtml(l, ev.week)).join("")}</div>` : `<p class="muted pad">Leg details weren't recorded for this week.</p>`}</details>`;
}

function slateOddsText(r) {
  const spread = r.spreadDetails ? esc(r.spreadDetails) : "—";
  const total = r.overUnder != null ? `O/U ${r.overUnder}` : "—";
  const ml = r.moneyline && (r.moneyline.home || r.moneyline.away)
    ? `${esc(r.away.abbreviation)} ${esc(r.moneyline.away ?? "—")} / ${esc(r.home.abbreviation)} ${esc(r.moneyline.home ?? "—")}`
    : "—";
  return { spread, total, ml };
}

function slateRowHtml(r) {
  const league = leagueLabel(r, conferenceNames ?? {});
  const kickoff = r.date ? fmtKickoff(r.date) : "TBD";
  const side = (t) => `${t.rank ? `#${t.rank} ` : ""}${esc(t.name)}`;
  const { spread, total, ml } = slateOddsText(r);
  return `<tr><td>${esc(kickoff)}</td><td>${league}</td><td>${side(r.away)} @ ${side(r.home)}</td><td class="num">${spread}</td><td class="num">${total}</td><td class="num">${ml}</td></tr>`;
}

function slateCardHtml(r) {
  const league = leagueLabel(r, conferenceNames ?? {});
  // Just the time, not the full date - the day section header already carries the date.
  const time = r.date ? new Date(r.date).toLocaleString([], { hour: "numeric", minute: "2-digit" }) : "TBD";
  const side = (t) => `${t.rank ? `<span class="slate-rank">#${t.rank}</span> ` : ""}${esc(t.name)}`;
  const { spread, total, ml } = slateOddsText(r);
  return `<div class="slate-card">
    <div class="slate-card-head"><span class="pill league-${esc(r.league)}">${league}</span><span class="slate-time">${esc(time)}</span></div>
    <div class="slate-matchup"><span class="slate-team">${side(r.away)}</span><span class="slate-at">@</span><span class="slate-team">${side(r.home)}</span></div>
    <div class="slate-odds"><span><b>Spread</b> ${spread}</span><span><b>Total</b> ${total}</span><span><b>ML</b> ${ml}</span></div>
    ${r.weather ? `<div class="slate-weather">${weatherText(r.weather)}</div>` : ""}
  </div>`;
}

function slateDayHtml(group, openDays) {
  const open = openDays?.has(group.key) ? openDays.get(group.key) : group.isToday || group.label === "Tomorrow";
  return `<details class="slate-day" data-day-key="${esc(group.key)}"${open ? " open" : ""}>
    <summary><span class="slate-day-label">${esc(group.label)}</span><span class="muted">${group.games.length} game${group.games.length === 1 ? "" : "s"}</span></summary>
    <div class="slate-grid">${group.games.map(slateCardHtml).join("")}</div>
  </details>`;
}

// The filter controls (select/input) are only created once, on first render, and kept in
// place after that - only the results area gets replaced on a filter change, so a user
// typing in the search box never loses focus/cursor position mid-keystroke.
function renderSlate() {
  const el = $("slate");
  if (slateError) {
    el.innerHTML = `<p class="error">Could not load this week's games: ${esc(slateError.message)}</p>`;
    el.dataset.ready = "";
    return;
  }
  if (!slateLoaded) {
    el.innerHTML = `<p class="muted">Loading…</p>`;
    return;
  }
  if (!el.dataset.ready) {
    el.innerHTML = `<div class="slate-intro"><h2>This Week</h2><p class="muted">NFL + CFB games kicking off in the next ${SLATE_WINDOW_DAYS} days, grouped by day — Today and Tomorrow start open, the rest tucked away so it's not a wall of games. Odds are DraftKings, pulled live from ESPN — the only odds provider ESPN exposes without a backend, so treat this as one market's number, not a shopped line.</p></div>
      <div class="slate-filters">
        <select id="slate-league" aria-label="Filter by league">
          <option value="all">All leagues</option>
          <option value="nfl">NFL</option>
          <option value="college-football">CFB</option>
        </select>
        <input id="slate-search" type="search" placeholder="Search a team…" value="${esc(slateFilter.query)}">
        <span id="slate-count" class="muted"></span>
      </div>
      <div id="slate-results"></div>
      <details class="slate-table-toggle"><summary>View as table</summary><div class="table-wrap"><table class="bd"><thead><tr><th>Kickoff</th><th>League</th><th>Matchup</th><th class="num">Spread</th><th class="num">Total</th><th class="num">Moneyline</th></tr></thead><tbody id="slate-tbody"></tbody></table></div></details>`;
    el.querySelector("#slate-league").value = slateFilter.league;
    el.querySelector("#slate-league").addEventListener("change", (e) => { slateFilter.league = e.target.value; renderSlate(); });
    el.querySelector("#slate-search").addEventListener("input", (e) => { slateFilter.query = e.target.value; renderSlate(); });
    el.dataset.ready = "1";
  }
  const openDays = new Map([...el.querySelectorAll("details.slate-day")].map((d) => [d.dataset.dayKey, d.open]));
  const filtered = filterSlateRows(slateRows, slateFilter);
  const days = groupSlateByDay(filtered);
  $("slate-results").innerHTML = days.length ? days.map((g) => slateDayHtml(g, openDays)).join("") : `<p class="muted">No games match.</p>`;
  $("slate-tbody").innerHTML = filtered.map(slateRowHtml).join("") || `<tr><td colspan="6">No games match.</td></tr>`;
  $("slate-count").textContent = `${filtered.length} of ${slateRows.length} games`;
}

async function loadSlate() {
  try {
    const dates = dateWindow(new Date(), SLATE_WINDOW_DAYS);
    const fetches = await Promise.all(dates.flatMap((d) => [
      fetchScoreboard("nfl", d).then((events) => ({ league: "nfl", events })).catch(() => ({ league: "nfl", events: [] })),
      fetchScoreboard("college-football", d).then((events) => ({ league: "college-football", events })).catch(() => ({ league: "college-football", events: [] })),
    ]));
    slateRows = buildSlateRows(fetches);
    slateError = null;
  } catch (e) {
    slateError = e;
  }
  slateLoaded = true;
  renderSlate();
}

function render() {
  const [current, ...past] = evaluated;
  $("current").innerHTML = current ? parlayHtml(current) : `<p class="muted">No parlays yet. Add one to <code>data/parlays.json</code>.</p>`;
  const rec = seasonRecord(evaluated.filter((e) => !e.week.example).map((e) => e.status));
  $("record").innerHTML = `<p class="record">Season record: <b>${rec.won}</b> won · <b>${rec.lost}</b> busted${rec.open ? ` · <b>${rec.open}</b> open` : ""}</p>`;
  $("history-wrap").hidden = past.length === 0;
  $("history").innerHTML = past.map(historyHtml).join("");
  renderBreakdown();
  renderShadow();
  tick();
}

function tick() {
  document.querySelectorAll("[data-kickoff]").forEach((el) => (el.textContent = countdown(el.dataset.kickoff)));
}

function anyLive() {
  return [...evaluated, ...shadowEvaluated].some((e) => e.counts.live > 0);
}

async function refresh() {
  clearCache();
  try {
    evaluated = await Promise.all(
      data.weeks.map(async (week) => {
        if (frozen.has(week.id)) return frozen.get(week.id);
        const ev = await evaluateWeek(week);
        const c = ev.counts;
        if (c.live === 0 && c.pending === 0 && c.unknown === 0) frozen.set(week.id, ev);
        return ev;
      })
    );
    if (shadowData?.weeks) {
      shadowEvaluated = await Promise.all(shadowData.weeks.map(async (week) => {
        const key = `shadow:${week.id}`;
        if (frozen.has(key)) return frozen.get(key);
        const ev = await evaluateWeek(week);
        const c = ev.counts;
        if (c.live === 0 && c.pending === 0 && c.unknown === 0) frozen.set(key, ev);
        return ev;
      }));
    }
    if (slateLoaded) await loadSlate();
    render();
    $("updated").textContent = `Last updated ${new Date().toLocaleTimeString()}`;
  } catch (e) {
    $("updated").innerHTML = `<span class="error">Update failed: ${esc(e.message)}</span>`;
  }
  clearTimeout(refreshTimer);
  refreshTimer = setTimeout(refresh, anyLive() ? 30_000 : 300_000);
}

async function main() {
  try {
    const res = await fetch("data/parlays.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`parlays.json ${res.status}`);
    data = await res.json();
    data.weeks.sort((a, b) => (a.weekOf !== b.weekOf ? (a.weekOf < b.weekOf ? 1 : -1) : (a.id < b.id ? 1 : -1))); // newest first, tie-broken by id
  } catch (e) {
    $("current").innerHTML = `<p class="error">Could not load data/parlays.json: ${esc(e.message)}</p>`;
    return;
  }
  try {
    const res = await fetch("data/shadow-book.json", { cache: "no-store" });
    if (!res.ok) throw new Error(`shadow-book.json ${res.status}`);
    shadowData = await res.json();
    shadowData.weeks.sort((a, b) => b.weekOf.localeCompare(a.weekOf));
  } catch (e) {
    shadowError = e;
  }
  try {
    const res = await fetch("data/conferences.json", { cache: "no-store" });
    if (res.ok) {
      conferenceNames = await res.json();
      delete conferenceNames._comment;
    }
  } catch {
    // Division report card just won't render; everything else works without it.
  }
  setInterval(tick, 1000);
  setupTabs();
  await refresh();
}

main();
