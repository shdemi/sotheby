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

const esc = (value) =>
  String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function metaTags(sim, canonicalUrl, fullTitle) {
  const description = simDescription(sim);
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
  const fullTitle = `${simTitle(sim)} · Sotheby's Mansion`;
  const BASE_BLOCK = /[ \t]*<!-- og:base[\s\S]*?<!-- \/og:base -->/;

  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(fullTitle)}</title>`)
    .replace(BASE_BLOCK, `    ${metaTags(sim, canonicalUrl, fullTitle)}`)
    .replace(
      '<script src="app.js"></script>',
      `<script>window.__SIM__ = ${payload};</script>\n  <script src="app.js"></script>`,
    );

  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": SIM_CACHE,
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/codes") {
      return handleCodes(request, env);
    }

    if (url.pathname === "/sim") {
      return handleSim(request, env, url);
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
