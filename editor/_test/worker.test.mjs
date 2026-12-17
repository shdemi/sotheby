/**
 * Checks the pages the Cloudflare Worker builds from index.html: the /sim share page
 * must carry window.__SIM__ ahead of app.js (whatever ?v= the tag has), and board
 * routes get their own title. No network: ASSETS is served from the repo folder.
 *
 *   node editor/_test/worker.test.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import worker from "../../worker.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");

let checks = 0;
let failures = 0;
function check(label, ok, detail) {
  checks++;
  if (ok) console.log(`  PASS  ${label}`);
  else {
    failures++;
    console.log(`  FAIL  ${label}`);
    if (detail !== undefined) console.log(`        ${detail}`);
  }
}

const env = {
  ASSETS: {
    async fetch(request) {
      const file = path.join(ROOT, new URL(request.url).pathname);
      if (!fs.existsSync(file)) return new Response("not found", { status: 404 });
      return new Response(fs.readFileSync(file));
    },
  },
};

console.log("\n=== /sim ===");
const simRes = await worker.fetch(new Request("https://sothebymansion.com/sim?lang=en"), env, {});
const simHtml = await simRes.text();
const appTag = simHtml.match(/<script src="app\.js(?:\?[^"]*)?"><\/script>/);
check("sim page answers 200", simRes.status === 200, simRes.status);
check("sim page injects window.__SIM__", simHtml.includes("window.__SIM__ = "));
check(
  "window.__SIM__ comes before app.js",
  Boolean(appTag) && simHtml.indexOf("window.__SIM__ = ") < simHtml.indexOf(appTag[0]),
);

console.log("\n=== board routes ===");
const tlRes = await worker.fetch(new Request("https://sothebymansion.com/timeline"), env, {});
const tlHtml = await tlRes.text();
check("timeline answers 200", tlRes.status === 200, tlRes.status);
check("timeline gets its own title", tlHtml.includes("<title>Timeline - Sotheby&#39;s Mansion</title>") || tlHtml.includes("<title>Timeline - Sotheby's Mansion</title>"), (tlHtml.match(/<title>[^<]*<\/title>/) || [])[0]);
const slashRes = await worker.fetch(new Request("https://sothebymansion.com/timeline/"), env, {});
check("trailing slash redirects", slashRes.status === 301, slashRes.status);

console.log(`\n${checks - failures}/${checks} checks passed.`);
if (failures > 0) process.exit(1);
