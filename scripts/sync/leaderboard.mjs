#!/usr/bin/env node
/**
 * Fetches the current Mane's Bulletin Discord Leaderboard season from Bluepoch
 * and writes a fallback snapshot to data/leaderboard_snapshot.json.
 * Used when /api/leaderboard is unavailable (local static dev servers or upstream downtime).
 */
import fs from "node:fs";
import path from "node:path";

const ORIGIN = "https://community-en.sl916.com";
const OUT = path.join(process.cwd(), "data", "leaderboard_snapshot.json");

async function postJson(endpoint, body) {
  const res = await fetch(`${ORIGIN}${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", lang: "en" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${endpoint} -> HTTP ${res.status}`);
  const json = await res.json();
  if (json.code !== 200) throw new Error(`${endpoint} -> code ${json.code}: ${json.msg}`);
  return json.data;
}

async function main() {
  const bosses = await postJson("/community/discord/ranking/actInfo", {});
  if (!Array.isArray(bosses) || !bosses.length) {
    throw new Error("actInfo returned no bosses");
  }
  const activityId = bosses[0].activityId;
  const lists = {};
  for (const boss of bosses) {
    for (const rankType of [0, 1]) {
      const key = `${activityId}:${boss.bossId}:${rankType}`;
      const entries = await postJson("/community/discord/ranking/list", {
        activityId,
        bossId: boss.bossId,
        rankType,
      });
      lists[key] = Array.isArray(entries) ? entries : [];
      console.log(`Fetched ${key}: ${lists[key].length} entries`);
    }
  }
  const snapshot = {
    fetchedAt: new Date().toISOString(),
    activityId,
    bosses,
    lists,
  };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(snapshot), "utf8");
  console.log(`Wrote ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(1)} KB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
