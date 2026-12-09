// recording.jsonl → recording.md: steps, consent, CSP, hits, loads, problems,
// a personal-data scan and every push in full. A test folder can add its own
// checks in checks.mjs: export default (records) => markdown.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { readRecords } from "./common.mjs"
import { TRACKING_COOKIE, consentShort, cspDirectives, cspFlags, decodeGcs, eventName, ga4Details, gcdShort, pushRest, withStatus } from "./format.mjs"
import { VENDOR_LABEL } from "./vendors.mjs"

const cell = (value, max = 140) => {
  const s = (typeof value === "string" ? value : JSON.stringify(value) ?? "").replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ")
  return s.length > max ? s.slice(0, max - 1) + "…" : s
}
const ref = (r) => `[#${r.seq}](#r${r.seq})`
const statusCell = (r) => (r._status ? (r._status.failed ? `✗ ${r._status.failed}` : r._status.status >= 400 ? `✗ ${r._status.status}` : String(r._status.status)) : "")
const NOISE = /^gtm\.(scrollDepth|timer|elementVisibility)$/

function oneLine(r) {
  switch (r.kind) {
    case "push": {
      const rest = pushRest(r.data)
      return `push **${eventName(r.data)}**${r.initial ? " (already in the array)" : ""} ${rest && Object.keys(rest).length ? "`" + cell(rest, 110) + "`" : ""}`
    }
    case "hit": {
      const via = r.route?.startsWith("first-party") ? ` via ${r.host}` : ""
      const consent = r.consent?.gcs || r.consent?.gcd ? ` · ${[r.consent.gcs, gcdShort(r.consent.gcd)].filter(Boolean).join(" ")}` : ""
      return `→ ${VENDOR_LABEL[r.vendor] ?? r.vendor} **${cell(r.event, 60)}** ${r.id ?? ""}${via}${consent} ${statusCell(r)}`
    }
    case "load":
      return `load ${r.vendor} ${r.id ?? r.host + (r.path ?? "")}${r.route?.startsWith("first-party") ? " (first-party)" : ""} ${statusCell(r)}`
    case "nav":
      return `page ${cell(r.url, 120)}${r.external ? " (other site)" : ""}`
    case "csp":
      return `**CSP ${r.disposition === "report" ? "report-only " : ""}violation**: ${cell(r.blockedURI, 80)} by \`${r.effectiveDirective}\``
    case "csp-policy":
      return `CSP policy (${r.source}): ${cspFlags(r.policy).join(", ") || "plain"}`
    case "state":
      return r.note ? `state: ${r.note}` : `state: consent ${consentShort(r.consent)} · GTM ${r.gtm?.loaded ? r.gtm.containers.join(", ") || "loaded" : "not loaded"} · tracking cookies: ${(r.cookies ?? []).filter((n) => TRACKING_COOKIE.test(n)).join(" ") || "none"}`
    case "error":
      return `**JS error**: ${cell(r.message, 120)}`
    case "note":
      return `_${r.text}_`
    default:
      return cell(r)
  }
}

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
function findEmails(value, at = "") {
  const out = []
  if (typeof value === "string") {
    if (EMAIL.test(value)) out.push(at)
  } else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) out.push(...findEmails(v, at ? `${at}.${k}` : k))
  }
  return out
}

export async function render(cfg) {
  const records = withStatus(readRecords(cfg.recording))
  const out = []
  const push = (...lines) => out.push(...lines)
  const real = records.filter((r) => r.seq)
  const first = real[0]?.t ?? ""
  const last = real.at(-1)?.t ?? ""
  const pushes = records.filter((r) => r.kind === "push")
  const hits = records.filter((r) => r.kind === "hit")

  push(`# Recording: ${cfg.title}`, "")
  push("| | |", "| :--- | :--- |")
  push(`| **Client** | ${cfg.client} (${cfg.domains.join(", ")}) |`)
  push(`| **Test** | \`${cfg.testDir}\` |`)
  push(`| **Raw** | \`${cfg.recording}\` |`)
  push(`| **Time** | ${first.slice(0, 19).replace("T", " ")} → ${last.slice(11, 19)} UTC |`)
  push(`| **Counts** | ${pushes.length} pushes · ${hits.length} hits · ${records.filter((r) => r.kind === "csp").length} CSP violations · ${records.filter((r) => r.kind === "error").length} page errors |`)
  push("", '"#" = `seq` in the recording. Rendered by `dlt render`.', "")

  // ----- steps -----
  push("## Steps", "")
  let currentStep = Symbol("none")
  for (const r of real) {
    if (r.kind === "push" && NOISE.test(r.data?.event ?? "")) continue
    if (r.kind === "mark") {
      push("", `### ${r.label}`, "", "| # | Time | What |", "| ---: | :--- | :--- |")
      currentStep = r.label
      continue
    }
    if (currentStep !== r.step && typeof currentStep === "symbol") {
      push(`### ${r.step ?? "(before the first step)"}`, "", "| # | Time | What |", "| ---: | :--- | :--- |")
      currentStep = r.step
    }
    push(`| ${ref(r)} | ${r.t.slice(11, 19)} | ${oneLine(r)} |`)
  }

  // ----- consent -----
  push("", "## Consent", "")
  const commands = pushes.filter((r) => Array.isArray(r.data?._gtag) && r.data._gtag[0] === "consent")
  const cmpPushes = pushes.filter((r) => /consent|cookie/i.test(r.data?.event ?? "") && !r.data?._gtag)
  push("**Consent mode commands** (`gtag('consent', …)` in the dataLayer):", "")
  if (commands.length) {
    push("| # | Step | Command | Values |", "| ---: | :--- | :--- | :--- |")
    for (const r of commands) push(`| ${ref(r)} | ${cell(r.step ?? "", 40)} | ${r.data._gtag[1]} | \`${cell(r.data._gtag[2] ?? {}, 160)}\` |`)
  } else push("None recorded.")
  if (cmpPushes.length) {
    push("", "**Consent-related events in the dataLayer:**", "", "| # | Step | Event | Data |", "| ---: | :--- | :--- | :--- |")
    for (const r of cmpPushes) push(`| ${ref(r)} | ${cell(r.step ?? "", 40)} | ${eventName(r.data)} | \`${cell(pushRest(r.data), 140)}\` |`)
  }
  const states = records.filter((r) => r.kind === "state" && !r.note)
  push("", "**State at each step** (consent mode as Google tags see it, CMP, tracking cookies; G granted · D denied · - not set):", "")
  if (states.length) {
    push("| # | Step | Consent | CMP | GTM | Tracking cookies |", "| ---: | :--- | :--- | :--- | :--- | :--- |")
    for (const r of states)
      push(`| ${ref(r)} | ${cell(r.step ?? "", 40)} | ${consentShort(r.consent)} | ${cell(r.cmp ?? {}, 60)} | ${r.gtm?.loaded ? r.gtm.containers.join(", ") : "not loaded"} | ${(r.cookies ?? []).filter((n) => TRACKING_COOKIE.test(n)).join(" ") || "none"} |`)
  } else push("No snapshots (they are taken at every `dlt mark`).")
  const googleHits = hits.filter((r) => r.consent && (r.consent.gcs || r.consent.gcd))
  push("", "**Consent on Google hits** (gcs = ad/analytics storage; gcd = ad, analytics, ad_user_data, ad_personalization, final state):", "")
  if (googleHits.length) {
    push("| # | Step | Hit | gcs | gcd | Other |", "| ---: | :--- | :--- | :--- | :--- | :--- |")
    for (const r of googleHits)
      push(`| ${ref(r)} | ${cell(r.step ?? "", 40)} | ${VENDOR_LABEL[r.vendor] ?? r.vendor} ${cell(r.event, 40)} | ${r.consent.gcs ? `${r.consent.gcs} (${decodeGcs(r.consent.gcs)})` : ""} | ${r.consent.gcd ? `${r.consent.gcd} → ${gcdShort(r.consent.gcd)}` : ""} | ${cell(Object.fromEntries(Object.entries(r.consent).filter(([k]) => k !== "gcs" && k !== "gcd")), 60)} |`)
    const denied = googleHits.filter((r) => /^G1.0$/.test(r.consent.gcs ?? ""))
    if (denied.length) push("", `${denied.length} hit(s) sent with analytics_storage denied (cookieless pings under advanced consent mode): ${denied.map(ref).join(", ")}.`)
  } else push("No Google hits with consent parameters.")

  // ----- CSP -----
  push("", "## Content Security Policy", "")
  const policies = records.filter((r) => r.kind === "csp-policy")
  if (policies.length) {
    for (const r of policies) {
      const d = cspDirectives(r.policy)
      push(`**${r.source}** on \`${cell(r.url, 100)}\` (${ref(r)}): ${cspFlags(r.policy).join(", ") || "plain"}`, "")
      for (const name of ["default-src", "script-src", "script-src-elem", "connect-src", "img-src", "frame-src", "report-uri", "report-to"]) if (d[name]) push(`- \`${name}\` ${cell(d[name].join(" "), 400)}`)
      push("")
    }
  } else push("No CSP on the client's pages (no header, no meta tag).", "")
  const violations = records.filter((r) => r.kind === "csp")
  if (violations.length) {
    push("| # | Step | Mode | Blocked | Directive | Source |", "| ---: | :--- | :--- | :--- | :--- | :--- |")
    for (const r of violations) push(`| ${ref(r)} | ${cell(r.step ?? "", 40)} | ${r.disposition === "report" ? "report-only" : "enforced"} | ${cell(r.blockedURI, 80)} | ${r.effectiveDirective} | ${cell(`${r.sourceFile ?? ""}${r.lineNumber ? ":" + r.lineNumber : ""}`, 70)} |`)
  } else push("No CSP violations recorded.")

  // ----- hits by vendor -----
  push("", "## Tracking hits", "")
  if (!hits.length) push("None recorded.")
  const vendors = [...new Set(hits.map((r) => r.vendor))]
  for (const vendor of vendors) {
    push(`### ${VENDOR_LABEL[vendor] ?? vendor}`, "", "| # | Step | Event | ID | Route | Status | Data |", "| ---: | :--- | :--- | :--- | :--- | :--- | :--- |")
    for (const r of hits.filter((h) => h.vendor === vendor)) {
      let data
      if (vendor === "ga4") {
        const d = ga4Details(r.params)
        const { page_location, page_referrer, page_title, engagement_time_msec, ...ev } = d.event
        data = [Object.keys(ev).length ? `params ${JSON.stringify(ev)}` : "", d.items.length ? `items ${JSON.stringify(d.items)}` : "", Object.keys(d.user).length ? `user ${JSON.stringify(d.user)}` : ""].filter(Boolean).join(" · ")
      } else data = JSON.stringify({ ...(r.event_id ? { event_id: r.event_id } : {}), ...(r.value ? { value: r.value, currency: r.currency } : {}), ...(r.transaction_id ? { transaction_id: r.transaction_id } : {}), ...(r.params ?? {}) })
      push(`| ${ref(r)} | ${cell(r.step ?? "", 40)} | ${cell(r.event, 50)} | ${r.id ?? ""} | ${r.route?.startsWith("first-party") ? cell(r.route, 40) : "direct"} | ${statusCell(r)} | ${cell(data, 260)} |`)
    }
    push("")
  }

  // ----- loads, problems -----
  const loads = records.filter((r) => r.kind === "load")
  push("## Script loads", "")
  if (loads.length) {
    push("| # | Step | What | Route | Status |", "| ---: | :--- | :--- | :--- | :--- |")
    for (const r of loads) push(`| ${ref(r)} | ${cell(r.step ?? "", 40)} | ${r.vendor} ${r.id ?? cell(r.host + (r.path ?? ""), 60)} | ${r.route?.startsWith("first-party") ? cell(r.route, 40) : "direct"} | ${statusCell(r)} |`)
  } else push("None recorded.")
  const failed = records.filter((r) => r._status && (r._status.failed || r._status.status >= 400))
  const errors = records.filter((r) => r.kind === "error")
  push("", "## Problems", "")
  if (!failed.length && !errors.length) push("No failed tracking requests, no uncaught page errors.")
  for (const r of failed) push(`- ${ref(r)} ${r.kind} ${VENDOR_LABEL[r.vendor] ?? r.vendor} ${r.event ?? r.id ?? ""}: ${statusCell(r)}${/BLOCKED_BY_CLIENT/.test(r._status.failed ?? "") ? " (a browser extension blocked it)" : ""}`)
  for (const r of errors) push(`- ${ref(r)} JS error: ${cell(r.message, 200)}`)

  // ----- personal data -----
  push("", "## Personal data scan", "")
  const leaks = []
  for (const r of pushes) for (const at of findEmails(r.data)) leaks.push(`- ${ref(r)} push ${eventName(r.data)}: plain e-mail in \`${at}\``)
  for (const r of hits) for (const at of findEmails(r.params)) leaks.push(`- ${ref(r)} ${VENDOR_LABEL[r.vendor] ?? r.vendor} ${r.event}: plain e-mail in \`${at}\``)
  push(...(leaks.length ? leaks : ["No plain e-mail address in any push or hit. (Hashes and other personal data are not checked automatically.)"]))

  // ----- test-specific checks -----
  const checksFile = path.join(cfg.testDir, "checks.mjs")
  if (fs.existsSync(checksFile)) {
    const mod = await import(pathToFileURL(checksFile).href + `?t=${Date.now()}`)
    push("", "## Test-specific checks", "", await mod.default(records))
  }

  // ----- every push -----
  push("", "## Every push", "")
  for (const r of pushes) {
    if (NOISE.test(r.data?.event ?? "")) continue
    push(`<a id="r${r.seq}"></a>**#${r.seq}** \`${eventName(r.data)}\` · ${r.t.slice(11, 19)} · ${r.step ?? "no step"} · ${cell(r.url, 90)}`, "", "```json", JSON.stringify(r.data, null, 2), "```", "")
  }
  // Anchors for the other records referenced above.
  push('<details><summary>Anchors for hits and other records</summary>', "")
  for (const r of real.filter((x) => x.kind !== "push")) push(`<a id="r${r.seq}"></a>#${r.seq} ${oneLine(r)}  `)
  push("", "</details>", "")

  const file = path.join(path.dirname(cfg.recording), "recording.md")
  fs.writeFileSync(file, out.join("\n"))
  return file
}
