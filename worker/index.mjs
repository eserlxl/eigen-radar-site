import {
  BASE_URL,
  DESK_IDS,
  RENDERER_VERSION,
  articlePublicPath,
  briefPublicPath,
  renderArticlePage,
  renderBriefPage,
} from "./render.mjs";
import {
  renderArchiveMonthPage,
  renderArchiveRootPage,
  renderHubPage,
  renderHubsIndexPage,
  renderNotFoundPage,
  renderVideosPage,
  renderWriterPage,
} from "./render-aggregate.mjs";

const INDEXNOW_KEY = "d11a80d5048331afed836342b6a31e2c";
const R2_PREFIX = "content/v1/";
const LANGS = new Set(["tr", "en"]);
const DESKS = new Set(DESK_IDS);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BRIEF_ID_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const WRITER_RE = /^[a-z0-9][a-z0-9._-]{0,79}$/;
const YEAR_MONTH_RE = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const HUB_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,79}$/;
const SECURITY_HEADERS = {
  "Strict-Transport-Security": "max-age=31536000",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "X-XSS-Protection": "0",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
};
const HTML_CACHE_CONTROL = "public, max-age=0, must-revalidate";
// Internal only: carries the content object's write time from the renderer to the cache
// decision, and never reaches a reader.
const CONTENT_WRITTEN_HEADER = "x-eigen-content-written";
let lastSiteEtag;

const FALLBACK_404 = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page not found — Eigen Radar</title></head><body><h1>Page not found</h1></body></html>`;

function normalizePathname(pathname) {
  let path = pathname;
  if (path.endsWith("/index.html")) {
    path = path.slice(0, -"index.html".length);
  }
  if (!path.endsWith("/")) {
    path += "/";
  }
  return path;
}

function parseDetailRoute(parts) {
  if (parts.length < 4 || !LANGS.has(parts[0]) || !DESKS.has(parts[1])) {
    return null;
  }
  const lang = parts[0];
  const desk = parts[1];
  if (parts[2] === "briefs") {
    if (parts.length !== 5 || !DATE_RE.test(parts[3]) || !BRIEF_ID_RE.test(parts[4])) {
      return null;
    }
    if (!/[a-z]/.test(parts[4])) {
      return null;
    }
    return {
      kind: "brief",
      lang,
      desk,
      date: parts[3],
      briefId: parts[4],
      slot: null,
      canonicalPath: `/${lang}/${desk}/briefs/${parts[3]}/${parts[4]}/`,
    };
  }
  if (parts.length !== 4 && parts.length !== 5) {
    return null;
  }
  const writer = parts[2];
  const date = parts[3];
  if (!WRITER_RE.test(writer) || !DATE_RE.test(date)) {
    return null;
  }
  let slot = 1;
  if (parts.length === 5) {
    const parsed = Number.parseInt(parts[4], 10);
    if (!/^\d+$/.test(parts[4]) || !Number.isSafeInteger(parsed) || parsed < 2) {
      return null;
    }
    slot = parsed;
  }
  return {
    kind: "article",
    lang,
    desk,
    writer,
    date,
    slot,
    canonicalPath: articlePublicPath(lang, desk, writer, date, slot),
  };
}

function parseAggregateRoute(parts) {
  if (parts.length < 2 || !LANGS.has(parts[0])) {
    return null;
  }
  const lang = parts[0];

  if (parts.length === 2 && parts[1] === "archive") {
    return { kind: "archive-root", lang, canonicalPath: `/${lang}/archive/` };
  }

  if (parts.length === 2 && parts[1] === "videos") {
    return { kind: "videos", lang, canonicalPath: `/${lang}/videos/` };
  }

  if (parts.length === 2 && parts[1] === "topics") {
    return { kind: "topics-index", lang, canonicalPath: `/${lang}/topics/` };
  }

  if (parts.length === 3 && parts[1] === "topics" && HUB_SLUG_RE.test(parts[2])) {
    return {
      kind: "topic-hub",
      lang,
      slug: parts[2],
      canonicalPath: `/${lang}/topics/${parts[2]}/`,
    };
  }

  if (
    parts.length === 3 &&
    DESKS.has(parts[1]) &&
    WRITER_RE.test(parts[2]) &&
    !DATE_RE.test(parts[2])
  ) {
    return {
      kind: "writer",
      lang,
      desk: parts[1],
      writer: parts[2],
      canonicalPath: `/${lang}/${parts[1]}/${parts[2]}/`,
    };
  }

  if (
    parts.length === 4 &&
    parts[1] === "archive" &&
    /^\d{4}$/.test(parts[2]) &&
    /^(?:0[1-9]|1[0-2])$/.test(parts[3])
  ) {
    const yearMonth = `${parts[2]}-${parts[3]}`;
    if (!YEAR_MONTH_RE.test(yearMonth)) {
      return null;
    }
    return {
      kind: "archive-month",
      lang,
      yearMonth,
      pageNo: 1,
      canonicalPath: `/${lang}/archive/${parts[2]}/${parts[3]}/`,
    };
  }

  if (
    parts.length === 6 &&
    parts[1] === "archive" &&
    /^\d{4}$/.test(parts[2]) &&
    /^(?:0[1-9]|1[0-2])$/.test(parts[3]) &&
    parts[4] === "page"
  ) {
    const yearMonth = `${parts[2]}-${parts[3]}`;
    const pageNo = Number.parseInt(parts[5], 10);
    if (!YEAR_MONTH_RE.test(yearMonth) || !/^\d+$/.test(parts[5])
        || !Number.isSafeInteger(pageNo) || pageNo < 2) {
      return null;
    }
    return {
      kind: "archive-month",
      lang,
      yearMonth,
      pageNo,
      canonicalPath: `/${lang}/archive/${parts[2]}/${parts[3]}/page/${pageNo}/`,
    };
  }

  return null;
}

export function parseRoute(pathname) {
  const path = normalizePathname(pathname);
  const parts = path.split("/").filter(Boolean);
  return parseDetailRoute(parts) || parseAggregateRoute(parts);
}

export function routeObjectKey(route, site = {}) {
  if (route?.kind === "article") {
    const suffix = route.slot >= 2 ? `-${route.slot}` : "";
    return `${R2_PREFIX}article/${route.desk}/${route.writer}/${route.date}${suffix}.json`;
  }
  if (route?.kind === "brief") {
    return `${R2_PREFIX}brief/${route.desk}/${route.date}/${route.briefId}.json`;
  }
  if (route?.kind === "writer") {
    return `${R2_PREFIX}writer/${route.desk}/${route.writer}.json`;
  }
  if (route?.kind === "archive-root") {
    const newest = site.archiveMonths?.[0]?.month;
    return newest ? `${R2_PREFIX}archive/${newest}.json` : null;
  }
  if (route?.kind === "archive-month") {
    return `${R2_PREFIX}archive/${route.yearMonth}.json`;
  }
  if (route?.kind === "topic-hub") {
    return `${R2_PREFIX}topics/${route.slug}.json`;
  }
  if (route?.kind === "videos") {
    return `${R2_PREFIX}videos.json`;
  }
  return null;
}

async function readJson(binding, key) {
  if (!binding) {
    return null;
  }
  const object = await binding.get(key);
  if (!object) {
    return null;
  }
  const text = await object.text();
  return {
    value: JSON.parse(text),
    identity: object.httpEtag || object.etag || await sha256Hex(text),
    // When this object was last written. A past edition is cached hard because it does
    // not change; a republished correction does, and needs to reach readers before that
    // day expires.
    uploaded: object.uploaded instanceof Date ? object.uploaded.getTime() : null,
  };
}

async function loadSite(env) {
  return readJson(env.CONTENT, `${R2_PREFIX}site.json`);
}

async function fetchNotFoundBody(env) {
  if (env.ASSETS) {
    const asset = await env.ASSETS.fetch(new URL("/404.html", BASE_URL));
    if (asset.ok) {
      return asset.text();
    }
  }
  return FALLBACK_404;
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(String(value)),
  );
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export async function dependencyEtag(
  contentIdentity,
  siteVersion,
  rendererVersion = RENDERER_VERSION,
) {
  const digest = await sha256Hex(JSON.stringify([
    String(contentIdentity ?? ""),
    String(siteVersion ?? ""),
    String(rendererVersion),
  ]));
  // Weak form on purpose: Cloudflare's HTML transforms drop strong ETags end-to-end,
  // and a weak validator survives them while keeping the dependency composition.
  return `W/"${digest}"`;
}

export function currentIstanbulDate(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en", {
      timeZone: "Europe/Istanbul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now).map(({ type, value }) => [type, value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function workerHeaders(extra = {}) {
  const headers = new Headers(SECURITY_HEADERS);
  headers.set("x-eigen-render", "worker");
  for (const [name, value] of Object.entries(extra)) {
    headers.set(name, value);
  }
  return headers;
}

async function ssrResponse(body, {
  status = 200,
  content,
  site,
  contentType = "text/html; charset=utf-8",
  headers: extraHeaders = {},
} = {}) {
  const headers = workerHeaders(extraHeaders);
  headers.set("content-type", contentType);
  headers.set(
    "etag",
    await dependencyEtag(content.identity, site?.value?.version),
  );
  if (typeof content?.uploaded === "number") {
    // Read and removed by the caller before the response leaves the Worker.
    headers.set(CONTENT_WRITTEN_HEADER, String(content.uploaded));
  }
  return new Response(body, { status, headers });
}

async function notFoundResponse(env, site) {
  if (site) {
    return ssrResponse(renderNotFoundPage(site.value, { baseUrl: BASE_URL }), {
      status: 404,
      content: site,
      site,
    });
  }
  const body = await fetchNotFoundBody(env);
  return ssrResponse(body, {
    status: 404,
    content: { identity: await sha256Hex(body) },
    site: null,
  });
}

async function redirect(location, content, site, status = 301) {
  return ssrResponse(null, {
    status,
    content,
    site,
    headers: { Location: location },
  });
}

async function htmlResponse(body, content, site, status = 200) {
  return ssrResponse(body, {
    status,
    content,
    site,
  });
}

// A past edition's page is pinned for a day because it does not change. Republishing a
// correction breaks that assumption, and on 2026-09-17 a corrected card stayed stale at
// the edge for hours while the origin served the new one: cf-cache-status HIT, age 29980.
// An object written within this window is treated as still settling.
const RECENT_WRITE_MS = 24 * 60 * 60 * 1000;

function routeEdgeTtl(route, status, uploadedMs = null) {
  if (status === 301 || status === 404) {
    return 60;
  }
  if (
    status === 200 &&
    (route?.kind === "article" || route?.kind === "brief") &&
    route.date < currentIstanbulDate()
  ) {
    const recent = typeof uploadedMs === "number"
      && Date.now() - uploadedMs < RECENT_WRITE_MS;
    return recent ? 300 : 86400;
  }
  return 300;
}

function cacheKeyFor(request, siteEtag) {
  const url = new URL(request.url);
  if (siteEtag) {
    url.searchParams.set("__eigen_detail", JSON.stringify([RENDERER_VERSION, siteEtag]));
  }
  return new Request(url, { method: "GET" });
}

function ifNoneMatch(request, response) {
  const expected = response.headers.get("etag");
  const supplied = request.headers.get("if-none-match");
  if (!expected || !supplied) {
    return response;
  }
  const matched = supplied.split(",").some((candidate) => {
    const tag = candidate.trim();
    return tag === "*" || tag.replace(/^W\//, "") === expected.replace(/^W\//, "");
  });
  return matched
    ? new Response(null, { status: 304, headers: new Headers(response.headers) })
    : response;
}

function writerKnown(site, desk, writerId) {
  return (site?.writers || []).some(
    (row) => row?.id === writerId && row?.topic === desk,
  );
}

function hubKnown(site, slug) {
  return (site?.hubs || []).some((row) => row?.slug === slug);
}

async function renderRoute(env, url, route) {
  if (!route || !route.canonicalPath) {
    return notFoundResponse(env, null);
  }

  const site = await loadSite(env);
  if (!site?.value) {
    return notFoundResponse(env, null);
  }

  if (route.kind === "article") {
    const payload = await readJson(env.CONTENT, routeObjectKey(route, site.value));
    if (!payload) {
      if (route.slot >= 2) {
        const base = await readJson(
          env.CONTENT,
          routeObjectKey({ ...route, slot: 1 }, site.value),
        );
        if (base) {
          return redirect(
            new URL(
              articlePublicPath(route.lang, route.desk, route.writer, route.date, 1),
              url,
            ).toString(),
            base,
            site,
          );
        }
      }
      return notFoundResponse(env, site);
    }
    if (route.slot >= 2 && (payload.value.routeSlot || 1) !== route.slot) {
      return redirect(
        new URL(
          articlePublicPath(route.lang, route.desk, route.writer, route.date, 1),
          url,
        ).toString(),
        payload,
        site,
      );
    }
    const html = renderArticlePage(payload.value, site.value, route.lang, {
      baseUrl: BASE_URL,
    });
    return htmlResponse(html, payload, site);
  }

  if (route.kind === "brief") {
    const payload = await readJson(env.CONTENT, routeObjectKey(route, site.value));
    if (!payload) {
      return notFoundResponse(env, site);
    }
    const html = renderBriefPage(payload.value, site.value, route.lang, {
      baseUrl: BASE_URL,
    });
    return htmlResponse(html, payload, site);
  }

  if (route.kind === "writer") {
    if (!writerKnown(site.value, route.desk, route.writer)) {
      return notFoundResponse(env, site);
    }
    const payload = await readJson(
      env.CONTENT,
      routeObjectKey(route, site.value),
    );
    if (!payload) {
      return notFoundResponse(env, site);
    }
    const html = renderWriterPage(payload.value, site.value, route.lang, {
      baseUrl: BASE_URL,
    });
    return htmlResponse(html, payload, site);
  }

  if (route.kind === "archive-root") {
    const months = site.value.archiveMonths || [];
    const newest = months[0]?.month;
    if (!newest) {
      const html = renderArchiveRootPage(
        site.value,
        route.lang,
        { month: null, entries: [] },
        { baseUrl: BASE_URL },
      );
      return htmlResponse(html, site, site);
    }
    const payload = await readJson(env.CONTENT, routeObjectKey(route, site.value));
    if (!payload) {
      return notFoundResponse(env, site);
    }
    const html = renderArchiveRootPage(site.value, route.lang, payload.value, {
      baseUrl: BASE_URL,
    });
    return htmlResponse(html, payload, site);
  }

  if (route.kind === "archive-month") {
    const payload = await readJson(
      env.CONTENT,
      routeObjectKey(route, site.value),
    );
    if (!payload) {
      return notFoundResponse(env, site);
    }
    const html = renderArchiveMonthPage(site.value, route.lang, payload.value, route.pageNo, {
      baseUrl: BASE_URL,
    });
    if (!html) {
      return notFoundResponse(env, site);
    }
    return htmlResponse(html, payload, site);
  }

  if (route.kind === "topics-index") {
    const html = renderHubsIndexPage(site.value, route.lang, { baseUrl: BASE_URL });
    return htmlResponse(html, site, site);
  }

  if (route.kind === "topic-hub") {
    if (!hubKnown(site.value, route.slug)) {
      return notFoundResponse(env, site);
    }
    const payload = await readJson(
      env.CONTENT,
      routeObjectKey(route, site.value),
    );
    if (!payload) {
      return notFoundResponse(env, site);
    }
    const html = renderHubPage(payload.value, site.value, route.lang, {
      baseUrl: BASE_URL,
    });
    return htmlResponse(html, payload, site);
  }

  if (route.kind === "videos") {
    const payload = await readJson(env.CONTENT, routeObjectKey(route, site.value));
    if (!payload) {
      return notFoundResponse(env, site);
    }
    const html = renderVideosPage(payload.value, site.value, route.lang, {
      baseUrl: BASE_URL,
    });
    return htmlResponse(html, payload, site);
  }

  return notFoundResponse(env, site);
}

export async function handleRequest(request, env) {
  const requestUrl = new URL(request.url);

  if (request.method === "GET" && requestUrl.pathname === "/__worker/health") {
    const site = await loadSite(env).catch(() => null);
    const siteVersion = typeof site?.value?.version === "string" && site.value.version
      ? site.value.version
      : null;
    return new Response(JSON.stringify({
      ok: siteVersion !== null,
      rendererVersion: RENDERER_VERSION,
      siteVersion,
    }), {
      status: siteVersion === null ? 503 : 200,
      headers: workerHeaders({
        "content-type": "application/json; charset=utf-8",
        "cache-control": "no-store",
        "x-robots-tag": "noindex",
      }),
    });
  }

  if (request.method === "GET" && requestUrl.pathname === `/${INDEXNOW_KEY}.txt`) {
    return new Response(INDEXNOW_KEY, {
      headers: workerHeaders({ "content-type": "text/plain; charset=utf-8" }),
    });
  }

  const previewPrefix = "/__worker/preview";
  const preview = request.method === "GET" && (
    requestUrl.pathname === previewPrefix ||
    requestUrl.pathname.startsWith(`${previewPrefix}/`)
  );
  const url = new URL(requestUrl);
  if (preview) {
    url.pathname = requestUrl.pathname.slice(previewPrefix.length) || "/";
  }
  const route = parseRoute(url.pathname);
  const detail = route?.kind === "article" || route?.kind === "brief";
  const cache = !preview && request.method === "GET" ? globalThis.caches?.default : null;
  let siteEtag;
  if (cache && detail) {
    try {
      const site = await env.CONTENT.head(`${R2_PREFIX}site.json`);
      if (site?.httpEtag) {
        siteEtag = lastSiteEtag = site.httpEtag;
      }
    } catch {
      // The last known ETag can still locate a cached response.
    }
  }
  const lookupEtag = detail ? siteEtag || lastSiteEtag : undefined;
  const cacheKey = cache && (!detail || lookupEtag) ? cacheKeyFor(request, lookupEtag) : null;

  if (cacheKey) {
    try {
      const cached = await cache.match(cacheKey);
      if (cached) {
        return ifNoneMatch(request, cached);
      }
    } catch {
      // Rendering remains available when the edge cache is unavailable.
    }
  }

  const response = await renderRoute(env, url, route);
  if (preview) {
    response.headers.set("cache-control", "no-store");
    response.headers.set("x-robots-tag", "noindex");
    return ifNoneMatch(request, response);
  }

  const writtenAt = Number(response.headers.get(CONTENT_WRITTEN_HEADER));
  response.headers.delete(CONTENT_WRITTEN_HEADER);
  const ttl = routeEdgeTtl(
    route, response.status, Number.isFinite(writtenAt) && writtenAt > 0 ? writtenAt : null,
  );
  response.headers.set(
    "cache-control",
    `${HTML_CACHE_CONTROL}, s-maxage=${ttl}`,
  );
  // A fallback key may refer to a different site snapshot than the one just rendered.
  if (cacheKey && (!detail || siteEtag)) {
    try {
      await cache.put(cacheKey, response.clone());
    } catch {
      // A failed cache write must not fail the rendered response.
    }
  }
  return ifNoneMatch(request, response);
}

export default {
  async fetch(request, env) {
    return handleRequest(request, env);
  },
};
