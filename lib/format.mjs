// How records read in the live feed, in `dlt show` and in the rendered report.
import { VENDOR_LABEL } from "./vendors.mjs"

const tty = process.stdout.isTTY && !process.env.NO_COLOR
const paint = (code) => (text) => (tty ? `\x1b[${code}m${text}\x1b[0m` : String(text))
export const c = {
  dim: paint("2"),
  bold: paint("1"),
  red: paint("31"),
  green: paint("32"),
  yellow: paint("33"),
  blue: paint("34"),
  magenta: paint("35"),
  cyan: paint("36"),
}

// ---------- consent ----------

// gcs: G1 + ad_storage + analytics_storage (1 granted, 0 denied, - not set).
export function decodeGcs(gcs) {
  const m = /^G1([01-])([01-])$/.exec(gcs ?? "")
  if (!m) return gcs ? `${gcs} (?)` : null
  const v = (ch) => (ch === "1" ? "granted" : ch === "0" ? "denied" : "not set")
  return `ad_storage ${v(m[1])}, analytics_storage ${v(m[2])}`
}

// gcd: letters at positions 2, 4, 6, 8 = ad_storage, analytics_storage,
// ad_user_data, ad_personalization. Google doesn't document the letters;
// this is the community-documented mapping (default → update).
const GCD = {
  l: "not set",
  p: "denied (default)",
  q: "denied → denied",
  t: "granted (default)",
  r: "denied → granted",
  m: "→ denied (update only)",
  n: "→ granted (update only)",
  u: "granted → denied",
  v: "granted → granted",
}
export const CONSENT_TYPES = ["ad_storage", "analytics_storage", "ad_user_data", "ad_personalization"]
export function decodeGcd(gcd) {
  if (!gcd || gcd.length < 9) return null
  return Object.fromEntries(CONSENT_TYPES.map((type, i) => [type, GCD[gcd[2 + i * 2]] ?? `? (${gcd[2 + i * 2]})`]))
}
// Final state per type from gcd, as G / D / -.
export function gcdShort(gcd) {
  if (!gcd || gcd.length < 9) return null
  const fin = (ch) => ({ t: "G", r: "G", n: "G", v: "G", p: "D", q: "D", m: "D", u: "D", l: "-" })[ch] ?? "?"
  return ["ad", "an", "aud", "ap"].map((k, i) => `${k}=${fin(gcd[2 + i * 2])}`).join(" ")
}

// State snapshot (google_tag_data.ics): effective value per type.
export function consentShort(consent) {
  if (!consent) return "n/a (no Google tag on the page)"
  const val = (e) => (e?.update ?? e?.default)
  return CONSENT_TYPES.map((t) => {
    const v = val(consent[t])
    return `${t.replace("_storage", "").replace("ad_user_data", "aud").replace("ad_personalization", "ap")}=${v === true ? "G" : v === false ? "D" : "-"}`
  }).join(" ")
}

export const TRACKING_COOKIE =
  /^(_ga|_ga_.+|_gid|_gat.*|_gcl_.+|FPID|FPLC|FPAU|_fbp|_fbc|_ttp|_tt_.+|_uetsid|_uetvid|_rdt_uuid|_rdt_cid|_scid|_sctr|_pin_unauth|_epik|_clck|_clsk|_hj.+|li_fat_id|_dc_gtm.+|ph_.+_posthog|dub_id|sid_.+)$/

// ---------- pushes ----------

export function eventName(data) {
  if (data && typeof data === "object") {
    if (data.event) return String(data.event)
    if (Array.isArray(data._gtag)) return `gtag ${data._gtag.slice(0, 2).join(" ")}`
  }
  return "(no event)"
}
export function pushRest(data) {
  if (!data || typeof data !== "object") return data
  const { event, "gtm.uniqueEventId": _id, eventCallback, eventTimeout, ...rest } = data
  return rest
}

// ---------- CSP ----------

export function cspDirectives(policy) {
  const out = {}
  for (const part of policy.split(";")) {
    const [name, ...values] = part.trim().split(/\s+/)
    if (name) out[name.toLowerCase()] = values
  }
  return out
}
export function cspFlags(policy) {
  const d = cspDirectives(policy)
  const script = d["script-src"] ?? d["default-src"] ?? []
  const flags = []
  if (script.some((v) => v.startsWith("'nonce-"))) flags.push("nonce")
  if (script.includes("'strict-dynamic'")) flags.push("strict-dynamic")
  if (script.includes("'unsafe-inline'")) flags.push("unsafe-inline")
  if (script.includes("'unsafe-eval'")) flags.push("unsafe-eval")
  if (!script.includes("'unsafe-eval'")) flags.push("NO unsafe-eval: GTM Custom JavaScript variables fail")
  if (script.some((v) => v.startsWith("'nonce-")) && !script.includes("'strict-dynamic'"))
    flags.push("nonce without strict-dynamic: scripts GTM injects need their hosts allowlisted")
  if (d["report-uri"] || d["report-to"]) flags.push("reports")
  return flags
}

// ---------- one line per record ----------

const time = (r) => (r.t ? r.t.slice(11, 19) : "--:--:--")
const short = (value, max) => {
  const s = typeof value === "string" ? value : JSON.stringify(value)
  return s.length > max ? s.slice(0, max - 1) + "…" : s
}

export function headline(r, width = 160) {
  const head = `${c.dim(time(r))} ${c.dim(("#" + (r.seq ?? "")).padEnd(5))}`
  const room = Math.max(40, width - 16)
  switch (r.kind) {
    case "mark":
      return `${head}${c.bold(c.cyan(`━━ ${r.label} ━━`))}`
    case "push": {
      const name = eventName(r.data)
      const cb = r.data?.eventCallback ? c.dim(" [eventCallback]") : ""
      const initial = r.initial ? c.dim(" [already in the array]") : ""
      const dl = r.dl && r.dl !== "dataLayer" ? c.dim(` ${r.dl}`) : ""
      const color = name.startsWith("gtag consent") ? c.yellow : name.startsWith("gtm.") ? c.dim : c.green
      const rest = pushRest(r.data)
      const restText = rest && Object.keys(rest).length ? " " + short(rest, room - name.length - 8) : ""
      return `${head}${color("push " + name)}${dl}${cb}${initial}${c.dim(restText)}`
    }
    case "hit": {
      const vendor = VENDOR_LABEL[r.vendor] ?? r.vendor
      const via = r.route?.startsWith("first-party") ? c.dim(` via ${r.host}`) : ""
      const gcs = r.consent?.gcs ? ` ${r.consent.gcs}` : ""
      const gcd = r.consent?.gcd ? ` ${gcdShort(r.consent.gcd)}` : ""
      const ids = [r.id, r.event_id ? `eid=${r.event_id}` : null, r.value ? `value=${r.value}` : null].filter(Boolean).join(" ")
      const status = r._status ? ` ${statusText(r._status)}` : ""
      return `${head}${c.magenta(`→ ${vendor}`)} ${c.bold(r.event)}${via} ${c.dim(ids)}${c.yellow(gcs + gcd)}${status}`
    }
    case "load": {
      const status = r._status ? ` ${statusText(r._status)}` : ""
      return `${head}${c.dim(`load ${r.vendor} ${r.id ?? r.host + (r.path ?? "")}${r.route?.startsWith("first-party") ? " (first-party)" : ""}`)}${status}`
    }
    case "nav":
      return `${head}${c.blue(`page ${short(r.url, room - 6)}`)}${r.external ? c.dim(" (other site)") : ""}`
    case "csp":
      return `${head}${c.red(`CSP ${r.disposition === "report" ? "report-only " : ""}blocked ${short(r.blockedURI || "?", 80)}`)} ${c.dim(`by ${r.effectiveDirective}${r.sourceFile ? ` in ${short(r.sourceFile, 60)}` : ""}`)}`
    case "csp-policy":
      return `${head}${c.dim(`CSP policy (${r.source}): ${cspFlags(r.policy).join(", ") || "plain"}`)}`
    case "state": {
      if (r.note) return `${head}${c.dim(`state: ${r.note}`)}`
      const tracking = (r.cookies ?? []).filter((n) => TRACKING_COOKIE.test(n))
      const cmp = r.cmp && Object.keys(r.cmp).length ? ` cmp=${short(r.cmp, 60)}` : ""
      const gtm = r.gtm?.loaded ? `GTM ${r.gtm.containers.join(",") || "loaded"}` : "GTM not loaded"
      const events = (r.dataLayer ?? []).flatMap((d) => d.gtmEvents)
      return `${head}${c.yellow(`state ${consentShort(r.consent)}`)}${c.dim(`${cmp} | ${gtm} [${events.join(" ") || "no gtm.* events"}] | tracking cookies: ${tracking.join(" ") || "none"}`)}`
    }
    case "error":
      return `${head}${c.red(`JS error ${short(r.message, room - 10)}`)}`
    case "note":
      return `${head}${c.dim(`note ${r.text}`)}`
    default:
      return `${head}${c.dim(short(r, room))}`
  }
}

export function statusText(s) {
  if (s.failed) return c.red(`✗ ${s.failed}`)
  if (s.status >= 400) return c.red(`✗ ${s.status}`)
  return c.dim(`${s.status}`)
}

// Attach request outcomes (status records) to their hits and loads.
export function withStatus(records) {
  const byRid = new Map()
  for (const r of records) if (r.kind === "status") byRid.set(r.rid, r)
  return records.filter((r) => r.kind !== "status").map((r) => (r.rid && byRid.has(r.rid) ? { ...r, _status: byRid.get(r.rid) } : r))
}

// ---------- details under a headline (dlt show, report) ----------

// GA4 items: pr1=idSKU~nmName~pr10~qt1 …
const ITEM_KEYS = { id: "item_id", nm: "item_name", br: "item_brand", ca: "item_category", va: "item_variant", pr: "price", qt: "quantity", cp: "coupon", ds: "discount", lp: "index", af: "affiliation", ln: "item_list_name", li: "item_list_id" }
function decodeItem(text) {
  const out = {}
  const custom = {} // k0=name ~ v0=value pairs: custom item parameters
  for (const part of text.split("~")) {
    const key = part.slice(0, 2)
    const value = part.slice(2)
    if (/^k\d$/.test(key)) (custom[key[1]] ??= {}).name = value
    else if (/^v\d$/.test(key)) (custom[key[1]] ??= {}).value = value
    else if (/^c[2-5]$/.test(key)) out[`item_category${key[1]}`] = value
    else out[ITEM_KEYS[key] ?? key] = value
  }
  for (const { name, value } of Object.values(custom)) if (name) out[name] = value
  return out
}

export function ga4Details(params = {}) {
  const event = {}
  const user = {}
  const items = []
  const other = {}
  for (const [k, v] of Object.entries(params)) {
    if (k.startsWith("ep.")) event[k.slice(3)] = v
    else if (k.startsWith("epn.")) event[k.slice(4)] = Number(v)
    else if (k.startsWith("up.")) user[k.slice(3)] = v
    else if (k.startsWith("upn.")) user[k.slice(4)] = Number(v)
    else if (/^pr\d+$/.test(k)) items.push(decodeItem(v))
    else other[k] = v
  }
  // Standard GA4 fields sent as short keys.
  for (const [k, name] of [["cu", "currency"], ["_et", "engagement_time_msec"], ["dl", "page_location"], ["dr", "page_referrer"], ["dt", "page_title"], ["uid", "user_id"]]) {
    if (other[k] !== undefined) {
      event[name] = other[k]
      delete other[k]
    }
  }
  return { event, user, items, other }
}

export function details(r) {
  const pad = (s) => s.split("\n").map((line) => "      " + line).join("\n")
  if (r.kind === "push") return pad(JSON.stringify(r.data, null, 2))
  if (r.kind === "hit" && r.vendor === "ga4") {
    const d = ga4Details(r.params)
    const lines = []
    lines.push(`params: ${JSON.stringify(d.event)}`)
    if (Object.keys(d.user).length) lines.push(`user properties: ${JSON.stringify(d.user)}`)
    if (d.items.length) lines.push(`items: ${JSON.stringify(d.items)}`)
    if (r.consent) {
      lines.push(`consent: ${[r.consent.gcs ? `gcs ${r.consent.gcs} = ${decodeGcs(r.consent.gcs)}` : null, r.consent.gcd ? `gcd ${r.consent.gcd} = ${JSON.stringify(decodeGcd(r.consent.gcd))}` : null, r.consent.npa ? `npa ${r.consent.npa}` : null, r.consent.dma ? `dma ${r.consent.dma}` : null].filter(Boolean).join(" · ")}`)
    }
    const keep = ["tid", "cid", "sid", "sct", "seg", "_s", "_ss", "_fv", "_nsi", "_p", "gtm", "tag_exp"]
    lines.push(`hit: ${JSON.stringify(Object.fromEntries(keep.filter((k) => d.other[k] !== undefined).map((k) => [k, d.other[k]])))}`)
    return pad(lines.join("\n"))
  }
  if (r.kind === "hit") {
    const lines = [`params: ${JSON.stringify(r.params ?? {})}`]
    if (r.consent) lines.push(`consent: ${JSON.stringify(r.consent)}${r.consent.gcs ? ` (${decodeGcs(r.consent.gcs)})` : ""}`)
    return pad(lines.join("\n"))
  }
  if (r.kind === "csp") return pad(JSON.stringify({ blockedURI: r.blockedURI, violatedDirective: r.violatedDirective, disposition: r.disposition, sourceFile: r.sourceFile, line: r.lineNumber, sample: r.sample }, null, 2))
  if (r.kind === "csp-policy") return pad(Object.entries(cspDirectives(r.policy)).map(([k, v]) => `${k} ${v.join(" ")}`).join("\n"))
  if (r.kind === "state" && !r.note) {
    return pad(
      [
        `consent (google_tag_data): ${JSON.stringify(r.consent ?? null)}`,
        `cmp: ${JSON.stringify(r.cmp ?? {})}`,
        `gtm: ${JSON.stringify(r.gtm ?? {})}`,
        `dataLayer: ${JSON.stringify(r.dataLayer ?? [])}`,
        `cookies: ${(r.cookies ?? []).join(" ")}`,
      ].join("\n"),
    )
  }
  return null
}

// ---------- a record as a markdown block for the test log (dlt md) ----------

export function toMarkdown(r) {
  const when = r.t ? r.t.slice(11, 19) : ""
  const fence = (value) => "```json\n" + JSON.stringify(value, null, 2) + "\n```"
  if (r.kind === "push") {
    return `**#${r.seq} push \`${eventName(r.data)}\`** · ${when} · ${r.url ?? ""}\n\n${fence(r.data)}`
  }
  if (r.kind === "hit") {
    const vendor = VENDOR_LABEL[r.vendor] ?? r.vendor
    const route = r.route?.startsWith("first-party") ? `via ${r.host}` : "direct"
    const status = r._status ? (r._status.failed ? ` · ✗ ${r._status.failed}` : ` · ${r._status.status}`) : ""
    const head = `**#${r.seq} → ${vendor} \`${r.event}\`** · ${when} · ${r.id ?? ""} ${route}${status}`
    if (r.vendor === "ga4") {
      const d = ga4Details(r.params)
      const body = { event: r.event, params: d.event }
      if (d.items.length) body.items = d.items
      if (Object.keys(d.user).length) body.user_properties = d.user
      if (r.consent) body.consent = { ...r.consent, ...(r.consent.gcs ? { gcs_meaning: decodeGcs(r.consent.gcs) } : {}), ...(r.consent.gcd ? { gcd_meaning: decodeGcd(r.consent.gcd) } : {}) }
      return `${head}\n\n${fence(body)}`
    }
    return `${head}\n\n${fence({ event: r.event, ...(r.event_id ? { event_id: r.event_id } : {}), ...(r.value ? { value: r.value, currency: r.currency } : {}), params: r.params ?? {}, ...(r.consent ? { consent: r.consent } : {}) })}`
  }
  if (r.kind === "state" && !r.note) return `**#${r.seq} state** · ${when}\n\n${fence({ consent: r.consent ?? null, cmp: r.cmp ?? {}, gtm: r.gtm ?? {}, cookies: r.cookies ?? [] })}`
  if (r.kind === "csp") return `**#${r.seq} CSP violation** · ${when}\n\n${fence({ blockedURI: r.blockedURI, directive: r.effectiveDirective, disposition: r.disposition, sourceFile: r.sourceFile, line: r.lineNumber })}`
  return `**#${r.seq} ${r.kind}** · ${when} · ${headline(r, 300).replace(/\x1b\[[0-9;]*m/g, "").slice(15).trim()}`
}
