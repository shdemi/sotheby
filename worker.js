import { setOgIndex } from "./api/_lib/og/assets.mjs";
import { setDictionary } from "./api/_lib/og/labels.mjs";
import { parsePromoCodes } from "./api/_lib/parse-codes.mjs";
import { normalizeSim, setRotations, simDescription, simImageQuery, simTitle } from "./api/_lib/sim/params.mjs";
import { fetchPromoWikitext, WIKI_PAGE } from "./api/_lib/wiki.mjs";
import i18nData from "./content/i18n.json" with { type: "json" };
import rotationsData from "./content/rotations.json" with { type: "json" };
import ogIndexData from "./data/og_index.json" with { type: "json" };

setOgIndex(ogIndexData);
setDictionary(i18nData);
setRotations(rotationsData);

const CODES_CACHE_OK = "public, s-maxage=21600, stale-while-revalidate=86400";
const CODES_CACHE_STALE = "public, s-maxage=300, stale-while-revalidate=60";
const SIM_CACHE = "public, s-maxage=300, stale-while-revalidate=3600";
const PAGE_CACHE = "public, max-age=300, s-maxage=300, stale-while-revalidate=3600";
const LB_API_ORIGIN = "https://community-en.sl916.com";
const LB_CACHE_HEADER = "public, max-age=300, s-maxage=900, stale-while-revalidate=1800";

const esc = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function pageMetaTags(canonicalUrl, fullTitle, description) {
  return [
    `<meta name="description" content="${esc(description)}" />`,
    `<link rel="canonical" href="${esc(canonicalUrl)}" />`,
    `<meta property="og:type" content="website" />`,
    `<meta property="og:site_name" content="Sotheby's Mansion" />`,
    `<meta property="og:title" content="${esc(fullTitle)}" />`,
    `<meta property="og:description" content="${esc(description)}" />`,
    `<meta property="og:url" content="${esc(canonicalUrl)}" />`,
    `<meta name="twitter:card" content="summary" />`,
    `<meta name="twitter:title" content="${esc(fullTitle)}" />`,
    `<meta name="twitter:description" content="${esc(description)}" />`,
  ].join("\n    ");
}

function metaTags(sim, canonicalUrl, fullTitle) {
  return pageMetaTags(canonicalUrl, fullTitle, simDescription(sim));
}

function queryFromUrl(url) {
  const query = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (key in query) {
      query[key] = Array.isArray(query[key]) ? [...query[key], value] : [query[key], value];
    } else {
      query[key] = value;
    }
  }
  return query;
}

async function handleCodes(request, env) {
  const baseHeaders = {
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
  };

  if (!["GET", "HEAD"].includes(request.method)) {
    return Response.json(
      { error: "method_not_allowed" },
      {
        status: 405,
        headers: {
          ...baseHeaders,
          Allow: "GET, HEAD",
        },
      },
    );
  }

  try {
    const { wikitext, revid, title } = await fetchPromoWikitext();
    const parsed = parsePromoCodes(wikitext);
    const body = JSON.stringify({
      source: WIKI_PAGE,
      title: title || "Promotional Code",
      revid: revid || null,
      fetchedAt: new Date().toISOString(),
      stale: false,
      ...parsed,
    });
    return new Response(request.method === "HEAD" ? null : body, {
      status: 200,
      headers: {
        ...baseHeaders,
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": CODES_CACHE_OK,
        "X-Codes-Source": "live",
        ETag: `W/"codes-${revid || parsed.current.length}"`,
      },
    });
  } catch (error) {
    try {
      const assetRes = await env.ASSETS.fetch(new Request(new URL("/data/promo_codes.json", request.url)));
      if (assetRes.ok) {
        const snapshot = await assetRes.json();
        const body = JSON.stringify({ ...snapshot, stale: true });
        return new Response(request.method === "HEAD" ? null : body, {
          status: 200,
          headers: {
            ...baseHeaders,
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": CODES_CACHE_STALE,
            "X-Codes-Source": "snapshot",
          },
        });
      }
    } catch {
      // Fall through to 502 error response.
    }

    return Response.json(
      { error: "wiki_unavailable", detail: String(error?.message || error) },
      {
        status: 502,
        headers: {
          ...baseHeaders,
          "Cache-Control": "no-store",
          "X-Codes-Source": "error",
        },
      },
    );
  }
}

async function handleSim(request, env, url) {
  const query = queryFromUrl(url);
  const sim = normalizeSim(query);
  const search = simImageQuery(sim);
  const canonicalUrl = `${url.origin}/sim${search ? `?${search}` : ""}`;

  const assetRes = await env.ASSETS.fetch(new Request(new URL("/index.html", request.url)));
  if (!assetRes.ok) {
    return new Response("index.html is missing from the asset bundle", {
      status: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  let html = await assetRes.text();
  const payload = JSON.stringify(sim).replaceAll("<", "\\u003c");
  const fullTitle = `${simTitle(sim)} - Sotheby's Mansion`;
  const BASE_BLOCK = /[ \t]*<!-- og:base[\s\S]*?<!-- \/og:base -->/;

  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(fullTitle)}</title>`)
    .replace(BASE_BLOCK, `    ${metaTags(sim, canonicalUrl, fullTitle)}`)
    // index.html loads app.js with a ?v= cache key, so match the tag with or without it.
    .replace(/<script src="app\.js(?:\?[^"]*)?"><\/script>/, (tag) => `<script>window.__SIM__ = ${payload};</script>\n  ${tag}`);

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": SIM_CACHE,
    },
  });
}

const PAGE_ROUTES = {
  "/timeline": {
    title: "Timeline - Sotheby's Mansion",
    description: "Reverse: 1999 upcoming banners and events timeline.",
  },
  "/timeline/history": {
    title: "Banners History - Sotheby's Mansion",
    description: "Reverse: 1999 banner history and rerun timeline.",
  },
  "/suitcase": {
    title: "Suitcase - Sotheby's Mansion",
    description: "Reverse: 1999 arcanist roster and psychube suitcase.",
  },
  "/suitcase/teams": {
    title: "Team Building - Sotheby's Mansion",
    description: "Reverse: 1999 team builder and saved squads.",
  },
  "/suitcase/statistics": {
    title: "Statistics - Sotheby's Mansion",
    description: "Reverse: 1999 roster statistics and collection breakdown.",
  },
  "/summon": {
    title: "Summon Tracker - Sotheby's Mansion",
    description: "Reverse: 1999 summon history tracker and pity statistics.",
  },
  "/planner": {
    title: "Planner - Sotheby's Mansion",
    description: "Reverse: 1999 pull calculator, character planner, and event shop planner.",
  },
  "/planner/calculator": {
    title: "Pull Calculator - Planner - Sotheby's Mansion",
    description: "Reverse: 1999 Clear Drop and Unilog pull calculator.",
  },
  "/planner/character": {
    title: "Character Planner - Planner - Sotheby's Mansion",
    description: "Reverse: 1999 character upgrade material and stamina planner.",
  },
  "/planner/event": {
    title: "Event Shop - Planner - Sotheby's Mansion",
    description: "Reverse: 1999 event shop planner and currency calculator.",
  },
  "/infobook": {
    title: "InfoBook - Sotheby's Mansion",
    description: "Reverse: 1999 arcanist builds, psychubes, farming stages, and damage formula.",
  },
  "/infobook/characters": {
    title: "Characters - InfoBook - Sotheby's Mansion",
    description: "Reverse: 1999 arcanist build guides, skills, insights, and euphorias.",
  },
  "/infobook/psychubes": {
    title: "Psychubes - InfoBook - Sotheby's Mansion",
    description: "Reverse: 1999 psychube stats, amplifications, and recommendations.",
  },
  "/infobook/stages": {
    title: "Stage Efficiency - InfoBook - Sotheby's Mansion",
    description: "Reverse: 1999 material farming stage efficiency guide.",
  },
  "/infobook/shops": {
    title: "Shop Efficiency - InfoBook - Sotheby's Mansion",
    description: "Reverse: 1999 event and permanent shop efficiency guide.",
  },
  "/infobook/formula": {
    title: "Damage Formula - InfoBook - Sotheby's Mansion",
    description: "Reverse: 1999 combat and damage calculation formulas.",
  },
  "/rotations": {
    title: "Rotations - Sotheby's Mansion",
    description: "Reverse: 1999 team skill rotations and turn-by-turn guides.",
  },
  "/tierlist": {
    title: "Tierlist - Sotheby's Mansion",
    description: "Reverse: 1999 character, psychube, archetype, and Mane's Bulletin tierlists.",
  },
  "/tierlist/characters": {
    title: "Characters - Tierlist - Sotheby's Mansion",
    description: "Reverse: 1999 character tierlist.",
  },
  "/tierlist/psychubes": {
    title: "Psychubes - Tierlist - Sotheby's Mansion",
    description: "Reverse: 1999 psychube tierlist.",
  },
  "/tierlist/manes-bulletin": {
    title: "Mane's Bulletin - Tierlist - Sotheby's Mansion",
    description: "Reverse: 1999 Mane's Bulletin boss team tierlist.",
  },
  "/tierlist/archetypes": {
    title: "Archetypes - Tierlist - Sotheby's Mansion",
    description: "Reverse: 1999 archetype team tierlist.",
  },
  "/tierlist/archetypes/manual": {
    title: "Archetypes (Manual) - Tierlist - Sotheby's Mansion",
    description: "Reverse: 1999 manual-play archetype team tierlist.",
  },
  "/tierlist/archetypes/auto": {
    title: "Archetypes (Auto) - Tierlist - Sotheby's Mansion",
    description: "Reverse: 1999 auto-play archetype team tierlist.",
  },
  "/leaderboard": {
    title: "Leaderboard - Sotheby's Mansion",
    description: "Reverse: 1999 Mane's Bulletin leaderboard and team analytics.",
  },
  "/leaderboard/overview": {
    title: "Overview - Leaderboard - Sotheby's Mansion",
    description: "Reverse: 1999 Mane's Bulletin leaderboard overview and analytics.",
  },
  "/leaderboard/characters": {
    title: "Characters - Leaderboard - Sotheby's Mansion",
    description: "Reverse: 1999 Mane's Bulletin character usage statistics.",
  },
  "/leaderboard/comps": {
    title: "Comps - Leaderboard - Sotheby's Mansion",
    description: "Reverse: 1999 Mane's Bulletin top team compositions.",
  },
  "/leaderboard/rankings": {
    title: "Rankings - Leaderboard - Sotheby's Mansion",
    description: "Reverse: 1999 Mane's Bulletin top score rankings.",
  },
};

const LB_TABS = new Set(["overview", "characters", "comps", "rankings"]);

function resolvePageRoute(pathname) {
  if (Object.prototype.hasOwnProperty.call(PAGE_ROUTES, pathname)) {
    return PAGE_ROUTES[pathname];
  }
  const rotMatch = pathname.match(/^\/rotations\/([^/]+)$/);
  if (rotMatch) {
    let rotId = rotMatch[1];
    try {
      rotId = decodeURIComponent(rotId);
    } catch {}
    const list = Array.isArray(rotationsData?.rotations) ? rotationsData.rotations : [];
    const found = list.find((r) => r && r.id === rotId);
    return {
      title: found?.name ? `${found.name} - Rotations - Sotheby's Mansion` : "Rotations - Sotheby's Mansion",
      description: "Reverse: 1999 team skill rotations and turn-by-turn guides.",
    };
  }
  const maneMatch = pathname.match(/^\/tierlist\/manes-bulletin\/([^/]+)$/);
  if (maneMatch) {
    let patch = maneMatch[1];
    try {
      patch = decodeURIComponent(patch);
    } catch {}
    return {
      title: `Mane's Bulletin ${patch} - Tierlist - Sotheby's Mansion`,
      description: `Reverse: 1999 Mane's Bulletin (${patch}) boss team tierlist.`,
    };
  }
  const lbMatch = pathname.match(/^\/leaderboard\/([^/]+)(?:\/([^/]+))?$/);
  if (lbMatch) {
    const [, first, second] = lbMatch;
    if (!second || LB_TABS.has(second)) {
      const tabLabel = second ? second[0].toUpperCase() + second.slice(1) : "";
      return {
        title: tabLabel ? `${tabLabel} - Leaderboard - Sotheby's Mansion` : "Leaderboard - Sotheby's Mansion",
        description: "Reverse: 1999 Mane's Bulletin leaderboard and team analytics.",
      };
    }
  }
  return null;
}

async function handlePageRoute(request, env, url, meta) {
  const canonicalUrl = `${url.origin}${url.pathname}`;
  const assetRes = await env.ASSETS.fetch(new Request(new URL("/index.html", request.url)));
  if (!assetRes.ok) {
    return new Response("index.html is missing from the asset bundle", {
      status: 500,
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }

  let html = await assetRes.text();
  const BASE_BLOCK = /[ \t]*<!-- og:base[\s\S]*?<!-- \/og:base -->/;
  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(meta.title)}</title>`)
    .replace(BASE_BLOCK, `    ${pageMetaTags(canonicalUrl, meta.title, meta.description)}`);

  return new Response(request.method === "HEAD" ? null : html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": PAGE_CACHE,
    },
  });
}

async function handleLeaderboard(request, ctx, url) {
  const baseHeaders = {
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
  };

  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        ...baseHeaders,
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      },
    });
  }

  if (!["GET", "HEAD"].includes(request.method)) {
    return Response.json(
      { error: "method_not_allowed" },
      { status: 405, headers: { ...baseHeaders, Allow: "GET, HEAD" } },
    );
  }

  const action = url.searchParams.get("action") || "actInfo";
  const lang = url.searchParams.get("lang") === "ja_JP" ? "ja_JP" : "en";
  let upstreamPath = "";
  let upstreamBody = {};
  let cacheKeyUrl = "";

  if (action === "actInfo") {
    upstreamPath = "/community/discord/ranking/actInfo";
    upstreamBody = {};
    cacheKeyUrl = `${url.origin}/api/leaderboard?action=actInfo&lang=${lang}`;
  } else if (action === "list") {
    const activityId = Number(url.searchParams.get("activityId"));
    const bossId = Number(url.searchParams.get("bossId"));
    const rankType = Number(url.searchParams.get("rankType"));
    if (!Number.isInteger(activityId) || !Number.isInteger(bossId) || ![0, 1].includes(rankType)) {
      return Response.json(
        { error: "invalid_params" },
        { status: 400, headers: { ...baseHeaders, "Cache-Control": "no-store" } },
      );
    }
    upstreamPath = "/community/discord/ranking/list";
    upstreamBody = { activityId, bossId, rankType };
    cacheKeyUrl = `${url.origin}/api/leaderboard?action=list&activityId=${activityId}&bossId=${bossId}&rankType=${rankType}&lang=${lang}`;
  } else {
    return Response.json(
      { error: "unknown_action" },
      { status: 400, headers: { ...baseHeaders, "Cache-Control": "no-store" } },
    );
  }

  const cache = typeof caches !== "undefined" ? caches.default : null;
  const cacheKey = cache ? new Request(cacheKeyUrl, { method: "GET" }) : null;
  if (cache && cacheKey && url.searchParams.get("refresh") !== "1") {
    const cached = await cache.match(cacheKey);
    if (cached) {
      const hitHeaders = new Headers(cached.headers);
      hitHeaders.set("X-Leaderboard-Cache", "HIT");
      return new Response(request.method === "HEAD" ? null : cached.body, {
        status: cached.status,
        headers: hitHeaders,
      });
    }
  }

  try {
    const upstreamRes = await fetch(`${LB_API_ORIGIN}${upstreamPath}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        lang,
      },
      body: JSON.stringify(upstreamBody),
    });
    if (!upstreamRes.ok) {
      throw new Error(`upstream_${upstreamRes.status}`);
    }
    const json = await upstreamRes.json();
    const body = JSON.stringify({
      ...json,
      fetchedAt: new Date().toISOString(),
    });
    const resHeaders = {
      ...baseHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": LB_CACHE_HEADER,
      "X-Leaderboard-Cache": "MISS",
    };
    const response = new Response(request.method === "HEAD" ? null : body, {
      status: 200,
      headers: resHeaders,
    });
    if (cache && cacheKey && json && json.code === 200) {
      const toCache = new Response(body, { status: 200, headers: resHeaders });
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(cache.put(cacheKey, toCache));
      } else {
        await cache.put(cacheKey, toCache);
      }
    }
    return response;
  } catch (error) {
    return Response.json(
      { error: "leaderboard_unavailable", detail: String(error?.message || error) },
      { status: 502, headers: { ...baseHeaders, "Cache-Control": "no-store" } },
    );
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    if (url.pathname === "/api/codes") {
      return handleCodes(request, env);
    }

    if (url.pathname === "/api/leaderboard") {
      return handleLeaderboard(request, ctx, url);
    }

    if (url.pathname === "/sim") {
      return handleSim(request, env, url);
    }

    if (url.pathname.length > 1 && url.pathname.endsWith("/")) {
      const stripped = url.pathname.slice(0, -1);
      if (resolvePageRoute(stripped)) {
        return Response.redirect(`${url.origin}${stripped}${url.search}`, 301);
      }
    }

    const pageRoute = resolvePageRoute(url.pathname);
    if (pageRoute) {
      return handlePageRoute(request, env, url, pageRoute);
    }

    if (url.pathname === "/api/og") {
      return Response.json(
        {
          error: "og_disabled",
          note: "Share cards were replaced by plain link previews; run scripts/og/render.mjs locally for PNG previews.",
        },
        { status: 501 },
      );
    }

    return env.ASSETS.fetch(request);
  },
};
