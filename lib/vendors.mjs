// Which requests leaving the browser are tracking hits, and what they carry.
// classify() returns a list of records (a GA4 batch request = one record per
// event) or null. Extend VENDOR rules here when a client uses another platform.

const DEFAULT_REDACT = ["token", "code", "state", "id_token", "access_token", "refresh_token", "password", "pwd", "secret", "otp", "authuser", "prompt"]

export function makeIsApp(domains) {
  return (url) => {
    try {
      const host = new URL(url).hostname
      return domains.some((d) => host === d || host.endsWith("." + d))
    } catch {
      return false
    }
  }
}

// Secrets in URLs (sign-in codes, tokens) are never written to disk.
export function cleanUrl(raw, extra = []) {
  try {
    const url = new URL(raw)
    for (const key of [...DEFAULT_REDACT, ...extra]) if (url.searchParams.has(key)) url.searchParams.set(key, "[redacted]")
    if (/token=|code=/i.test(url.hash)) url.hash = "#[redacted]"
    return url.toString()
  } catch {
    return raw
  }
}

function cleanParams(params, extra) {
  const out = {}
  for (const [key, value] of Object.entries(params)) {
    out[key] = typeof value === "string" && /^https?:\/\//.test(value) ? cleanUrl(value, extra) : value
  }
  return out
}

function parseBody(body) {
  if (!body) return {}
  if (/Content-Disposition/i.test(body)) {
    const out = {}
    const re = /name="([^"]+)"\r?\n\r?\n([\s\S]*?)\r?\n--/g
    let m
    while ((m = re.exec(body))) out[m[1]] = m[2]
    return out
  }
  const trimmed = body.trim()
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      return JSON.parse(trimmed)
    } catch {
      return {}
    }
  }
  return Object.fromEntries(new URLSearchParams(body))
}

const CONSENT_KEYS = ["gcs", "gcd", "dma", "dma_cps", "npa", "pscdl", "gcu", "consent"]
function pickConsent(params) {
  const out = {}
  for (const key of CONSENT_KEYS) if (params[key] !== undefined) out[key] = params[key]
  return Object.keys(out).length ? out : undefined
}

export const isGoogleHost = (host) =>
  /(^|\.)(google-analytics\.com|analytics\.google\.com|googletagmanager\.com|doubleclick\.net|googleadservices\.com|googlesyndication\.com)$/.test(host) ||
  /(^|\.)google\.[a-z.]+$/.test(host)

// Script loads worth seeing in the timeline (containers, pixels, CMPs).
const LOADERS = [
  ["meta", (h, p) => h === "connect.facebook.net" && /fbevents\.js$/.test(p)],
  ["tiktok", (h, p) => h === "analytics.tiktok.com" && p.includes("/i18n/pixel/")],
  ["uet", (h, p) => h === "bat.bing.com" && /bat\.js$/.test(p)],
  ["linkedin", (h) => h === "snap.licdn.com"],
  ["x", (h) => h === "static.ads-twitter.com"],
  ["reddit", (h, p) => h === "www.redditstatic.com" && p.includes("pixel")],
  ["seznam", (h, p) => h === "c.seznam.cz" && /\.js$/.test(p)],
  ["cmp:cookiebot", (h) => /(^|\.)cookiebot\.(com|eu)$/.test(h)],
  ["cmp:onetrust", (h) => /(^|\.)(cookielaw\.org|onetrust\.com)$/.test(h)],
  ["cmp:cookiefirst", (h) => /(^|\.)cookiefirst\.com$/.test(h)],
  ["cmp:didomi", (h) => h === "sdk.privacy-center.org"],
  ["cmp:usercentrics", (h) => /(^|\.)usercentrics\.eu$/.test(h)],
  ["cmp:axeptio", (h) => /(^|\.)axept\.io$/.test(h)],
  ["cmp:hubspot", (h) => h === "js.hs-banner.com"],
  ["cmp:iubenda", (h) => /(^|\.)iubenda\.com$/.test(h)],
]

/**
 * @param {string} rawUrl
 * @param {{method?: string, postData?: string|null, resourceType?: string, sgtm?: boolean, redact?: string[]}} o
 */
export function classify(rawUrl, o = {}) {
  let u
  try {
    u = new URL(rawUrl)
  } catch {
    return null
  }
  const host = u.hostname
  const p = u.pathname
  const q = Object.fromEntries(u.searchParams)
  const redact = o.redact ?? []
  // google = Google's own endpoint; first-party = the client's server container
  // or another own-host transport; direct = straight to the vendor.
  const ownTransport = o.sgtm || /\/g\/collect$/.test(p) || /\/gtm\.js$/.test(p) || /\/gtag\/js$/.test(p)
  const route = isGoogleHost(host) ? "google" : ownTransport ? `first-party ${host}` : "direct"
  const hit = (vendor, event, extra = {}) => ({ kind: "hit", vendor, route, host, event: event ?? "(none)", ...extra })

  // GA4, straight to Google or through a server container.
  if (/\/g\/collect$/.test(p)) {
    const lines = (o.postData ?? "")
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
    const events = lines.length ? lines.map((line) => ({ ...q, ...Object.fromEntries(new URLSearchParams(line)) })) : [q]
    return events.map((params) =>
      hit("ga4", params.en, { id: params.tid, consent: pickConsent(params), params: cleanParams(params, redact) }),
    )
  }

  // Script loads: GTM and gtag from any host (first-party loaders too), vendor pixels, CMPs.
  if (o.resourceType === "script") {
    if (/\/gtm\.js$/.test(p) && q.id) return [{ kind: "load", vendor: "gtm", route, host, id: q.id }]
    if (/\/gtag\/js$/.test(p)) return [{ kind: "load", vendor: "gtag", route, host, id: q.id }]
    const loader = LOADERS.find(([, test]) => test(host, p))
    if (loader) return [{ kind: "load", vendor: loader[0], route, host, path: p }]
    if (o.sgtm) return [{ kind: "load", vendor: "sgtm", route, host, path: p }]
    return null
  }

  // Google tag (gtag) /ccm/collect pings.
  if (isGoogleHost(host) && /\/ccm\/collect$/.test(p)) {
    return [hit("google-tag", q.en, { id: q.tid, consent: pickConsent(q), params: cleanParams(q, redact) })]
  }

  // Google Ads conversions and remarketing.
  const ads = isGoogleHost(host) && p.match(/\/pagead\/(1p-conversion|conversion|viewthroughconversion|1p-user-list)\/(\d+)/)
  if (ads) {
    const type = ads[1].includes("conversion") && !ads[1].startsWith("viewthrough") ? "conversion" : "remarketing"
    return [
      hit("google-ads", q.label ? `${type} ${q.label}` : type, {
        id: `AW-${ads[2]}`,
        value: q.value,
        currency: q.currency_code,
        transaction_id: q.oid,
        consent: pickConsent(q),
        params: cleanParams(q, redact),
      }),
    ]
  }

  // Floodlight (Campaign Manager 360).
  if (host.endsWith("fls.doubleclick.net") || (host === "ad.doubleclick.net" && p.startsWith("/activity"))) {
    const f = Object.fromEntries(
      p
        .split(";")
        .slice(1)
        .map((kv) => kv.split("="))
        .filter((kv) => kv.length === 2),
    )
    return [hit("floodlight", `${f.type ?? "?"}/${f.cat ?? "?"}`, { id: f.src, consent: pickConsent({ ...q, ...f }), params: { ...f, ...cleanParams(q, redact) } })]
  }

  // Meta Pixel.
  if (/(^|\.)facebook\.com$/.test(host) && /^\/tr\/?$/.test(p)) {
    const params = { ...q, ...parseBody(o.postData) }
    return [hit("meta", params.ev, { id: params.id, event_id: params.eid, params: cleanParams(params, redact) })]
  }

  // TikTok Pixel (JSON body, sometimes batched).
  if (host === "analytics.tiktok.com" && p.startsWith("/api/v2/pixel")) {
    const body = parseBody(o.postData)
    const items = Array.isArray(body.batch) ? body.batch : [body]
    return items.map((it) =>
      hit("tiktok", it.event, { id: it.context?.pixel?.code ?? it.pixel_code, event_id: it.event_id, params: { properties: it.properties } }),
    )
  }

  // Microsoft UET.
  if (host === "bat.bing.com" && p.startsWith("/action")) {
    return [hit("uet", q.evt === "custom" ? (q.ea ?? "custom") : q.evt, { id: q.ti, value: q.gv, currency: q.gc, params: cleanParams(q, redact) })]
  }

  // LinkedIn Insight Tag.
  if (/(^|\.)ads\.linkedin\.com$/.test(host) && (p.startsWith("/collect") || p.startsWith("/wa"))) {
    const body = parseBody(o.postData)
    const conversion = q.conversionId ?? body.conversionId
    return [hit("linkedin", conversion ? `conversion ${conversion}` : "pageview", { id: q.pid ?? body.pids?.join?.(","), params: { ...cleanParams(q, redact) } })]
  }

  // X (Twitter) pixel.
  if ((host === "analytics.twitter.com" || host === "t.co") && p.includes("/i/adsct")) {
    let event = "adsct"
    try {
      const parsed = JSON.parse(q.events ?? "null")
      if (Array.isArray(parsed) && parsed[0]) event = parsed[0][0]
    } catch {
      /* keep adsct */
    }
    return [hit("x", event, { id: q.txn_id, params: cleanParams(q, redact) })]
  }

  // Reddit Pixel.
  if (host === "alb.reddit.com" && p.startsWith("/rp.gif")) {
    return [hit("reddit", q.event, { id: q.id, params: cleanParams(q, redact) })]
  }

  // Pinterest Tag.
  if (host === "ct.pinterest.com" && (p.startsWith("/v3") || p.startsWith("/user"))) {
    return [hit("pinterest", q.event, { id: q.tid, params: cleanParams(q, redact) })]
  }

  // Snap Pixel.
  if (host === "tr.snapchat.com") {
    const body = parseBody(o.postData)
    return [hit("snap", body.ev ?? q.ev ?? p, { id: body.pid ?? q.pid, params: {} })]
  }

  // Seznam (Sklik) retargeting and conversions.
  if (host === "c.seznam.cz" && p.startsWith("/retargeting")) {
    return [hit("seznam", "retargeting", { id: q.id, consent: pickConsent(q), params: cleanParams(q, redact) })]
  }
  if (host === "c.imedia.cz" && p.startsWith("/checkConversion")) {
    return [hit("seznam", "conversion", { id: q.id, value: q.value, consent: pickConsent(q), params: cleanParams(q, redact) })]
  }

  // Product analytics and link tracking that some clients use.
  if (/(^|\.)posthog\.com$/.test(host) && /^\/(e|i\/v0\/e|batch|capture)\/?$/.test(p)) {
    return [hit("posthog", "batch", { params: {} })]
  }
  if (host === "api.dub.co") return [hit("dub", p, { params: cleanParams(q, redact) })]

  // Anything else sent to the client's server container.
  if (o.sgtm) return [hit("sgtm", p, { params: cleanParams(q, redact) })]
  return null
}

export const VENDOR_LABEL = {
  ga4: "GA4",
  "google-tag": "Google tag",
  "google-ads": "Google Ads",
  floodlight: "Floodlight",
  meta: "Meta",
  tiktok: "TikTok",
  uet: "Microsoft UET",
  linkedin: "LinkedIn",
  x: "X",
  reddit: "Reddit",
  pinterest: "Pinterest",
  snap: "Snap",
  seznam: "Seznam",
  posthog: "PostHog",
  dub: "Dub",
  sgtm: "sGTM",
}
