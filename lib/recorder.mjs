// dataLayer recorder. Attaches to the test Chrome (started with a debugging
// port) and appends one JSON line per event to the test's recording.jsonl:
//   push        every dataLayer.push on the client's site (top frame), incl. gtag() consent calls
//   nav         every page load / SPA URL change (other sites: host + path only)
//   hit / load  tracking requests (GA4, sGTM, Google Ads, Meta, …) and container/pixel/CMP script loads
//   status      the outcome of a hit or load (no seq number, joined to it by rid)
//   csp         Content-Security-Policy violations; csp-policy: the policy itself
//   state       consent mode state, CMP, GTM, cookie names; taken at every mark
//   mark        a step label; error: uncaught page errors; note: recorder notes
// Claude drives the same window through a local control endpoint (dlt run);
// the user uses the window by hand. Both are recorded the same way.
import { chromium } from "playwright-core"
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { classify, cleanUrl, makeIsApp } from "./vendors.mjs"

const cfg = JSON.parse(fs.readFileSync(process.argv[2], "utf8"))
const isApp = makeIsApp(cfg.domains)
const clean = (url) => cleanUrl(url, cfg.redactParams)
const sgtmHost = (host) => cfg.sgtmHosts.some((h) => host === h || host.endsWith("." + h))
fs.mkdirSync(path.dirname(cfg.recording), { recursive: true })

// Continue numbering (and the current step) when restarted on the same file.
let seq = 0
let step = null
if (fs.existsSync(cfg.recording)) {
  for (const line of fs.readFileSync(cfg.recording, "utf8").split("\n")) {
    try {
      const r = JSON.parse(line)
      if (r.seq) seq = Math.max(seq, r.seq)
      if (r.kind === "mark") step = r.label
    } catch {
      /* skip */
    }
  }
}
function write(record) {
  const line = { seq: ++seq, t: new Date().toISOString(), step, ...record }
  fs.appendFileSync(cfg.recording, JSON.stringify(line) + "\n")
  return line.seq
}
const writeStatus = (record) => fs.appendFileSync(cfg.recording, JSON.stringify({ seq: null, t: new Date().toISOString(), kind: "status", ...record }) + "\n")

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${cfg.cdpPort}`)
const context = browser.contexts()[0]

// ---------- in-page hooks ----------

await context.exposeBinding("__dltRecord", ({ frame }, msg) => {
  let url
  try {
    url = frame.url()
  } catch {
    return
  }
  if (!isApp(url) || !msg) return
  if (msg.type === "push") write({ kind: "push", dl: msg.name, initial: msg.initial || undefined, url: clean(url), data: msg.entry })
  else if (msg.type === "csp") write({ kind: "csp", url: clean(url), ...msg.v, blockedURI: /^https?:/.test(msg.v.blockedURI) ? clean(msg.v.blockedURI) : msg.v.blockedURI })
  else if (msg.type === "csp-meta") write({ kind: "csp-policy", source: "meta tag", url: clean(url), policy: msg.policy.replace(/'nonce-[^']+'/g, "'nonce-…'") })
})

// Runs before the page's own scripts. Wraps window.dataLayer so every push is
// seen at push time, also right before a redirect. GTM later puts its own
// push on top, which calls ours first.
await context.addInitScript((names) => {
  if (window !== window.top) return
  const send = (msg) => {
    try {
      window.__dltRecord(msg)
    } catch {
      /* never break the page */
    }
  }
  const describe = (el) => {
    try {
      const cls = typeof el.className === "string" && el.className.trim() ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : ""
      return `[element ${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${cls}]`
    } catch {
      return "[element]"
    }
  }
  const safe = (value) => {
    const seen = new WeakSet()
    try {
      const json = JSON.stringify(value, function (_key, inner) {
        if (typeof inner === "function") return "[function]"
        if (typeof inner === "undefined") return "[undefined]"
        if (typeof Element !== "undefined" && inner instanceof Element) return describe(inner)
        if (inner === window) return "[window]"
        if (typeof Event !== "undefined" && inner instanceof Event) return `[event ${inner.type}]`
        if (inner && typeof inner === "object") {
          if (Object.prototype.toString.call(inner) === "[object Arguments]") return { _gtag: Array.from(inner) }
          if (seen.has(inner)) return "[ref]"
          seen.add(inner)
        }
        return inner
      })
      return json === undefined ? null : JSON.parse(json)
    } catch (error) {
      return { _unserializable: String(error) }
    }
  }
  const wrap = (name, layer) => {
    if (!Array.isArray(layer) || layer.__dltWrapped) return layer
    for (const entry of layer) send({ type: "push", name, initial: true, entry: safe(entry) })
    const previous = layer.push
    layer.push = function (...entries) {
      for (const entry of entries) send({ type: "push", name, entry: safe(entry) })
      return previous.apply(this, entries)
    }
    Object.defineProperty(layer, "__dltWrapped", { value: true })
    return layer
  }
  for (const name of names) {
    let layer
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        get: () => layer,
        set: (value) => {
          layer = wrap(name, value)
        },
      })
    } catch {
      /* already defined by something else */
    }
  }
  document.addEventListener(
    "securitypolicyviolation",
    (e) =>
      send({
        type: "csp",
        v: {
          blockedURI: e.blockedURI,
          violatedDirective: e.violatedDirective,
          effectiveDirective: e.effectiveDirective,
          disposition: e.disposition,
          sourceFile: e.sourceFile,
          lineNumber: e.lineNumber,
          sample: e.sample || undefined,
        },
      }),
    true,
  )
  document.addEventListener("DOMContentLoaded", () => {
    for (const m of document.querySelectorAll('meta[http-equiv="Content-Security-Policy" i]')) send({ type: "csp-meta", policy: m.content })
  })
}, cfg.dataLayerNames)

// ---------- pages, navigations, CSP headers, errors ----------

let lastActive = null
const seenPolicies = new Set()
function watchPage(page) {
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return
    const url = frame.url()
    if (!/^https?:/.test(url)) return
    lastActive = page
    if (isApp(url)) write({ kind: "nav", url: clean(url) })
    else {
      const u = new URL(url)
      write({ kind: "nav", url: u.origin + u.pathname, external: true })
    }
  })
  page.on("pageerror", (error) => {
    try {
      if (isApp(page.url())) write({ kind: "error", message: String(error?.message ?? error).slice(0, 400) })
    } catch {
      /* page gone */
    }
  })
  page.on("response", async (response) => {
    try {
      if (!response.request().isNavigationRequest() || response.frame() !== page.mainFrame() || !isApp(response.url())) return
      const headers = await response.allHeaders()
      for (const name of ["content-security-policy", "content-security-policy-report-only"]) {
        if (!headers[name]) continue
        const policy = headers[name].replace(/'nonce-[^']+'/g, "'nonce-…'")
        const key = new URL(response.url()).host + "|" + name + "|" + policy
        if (seenPolicies.has(key)) continue
        seenPolicies.add(key)
        write({ kind: "csp-policy", source: name.endsWith("only") ? "header, report-only" : "header", url: clean(response.url()), policy })
      }
    } catch {
      /* response gone */
    }
  })
}
context.pages().forEach(watchPage)
context.on("page", (page) => {
  lastActive = page
  watchPage(page)
})

// ---------- tracking requests ----------

const ridOf = new WeakMap()
let rid = 0
context.on("request", (request) => {
  const url = request.url()
  let host
  try {
    host = new URL(url).hostname
  } catch {
    return
  }
  let from = null
  try {
    from = request.frame().page().url()
  } catch {
    /* service worker or gone */
  }
  const sgtm = sgtmHost(host)
  if (from && !isApp(from) && !sgtm) return // another site in the test window
  let postData = null
  try {
    postData = request.postData()?.slice(0, 200_000) ?? null
  } catch {
    /* binary body */
  }
  const records = classify(url, { method: request.method(), postData, resourceType: request.resourceType(), sgtm, redact: cfg.redactParams })
  if (!records) return
  const id = ++rid
  ridOf.set(request, id)
  for (const record of records) write({ ...record, rid: id })
})
context.on("requestfinished", async (request) => {
  const id = ridOf.get(request)
  if (!id) return
  try {
    writeStatus({ rid: id, status: (await request.response())?.status() ?? null })
  } catch {
    /* ignore */
  }
})
context.on("requestfailed", (request) => {
  const id = ridOf.get(request)
  if (id) writeStatus({ rid: id, failed: request.failure()?.errorText ?? "failed" })
})

// ---------- helpers for dlt run ----------

const visible = (page) =>
  Promise.race([page.evaluate(() => document.visibilityState === "visible").catch(() => false), new Promise((r) => setTimeout(() => r(false), 800))])

// The tab the user is looking at; else the last one that navigated.
async function currentPage() {
  const pages = context.pages().filter((p) => !p.isClosed())
  const web = pages.filter((p) => /^(https?:|about:blank)/.test(p.url()))
  const flags = await Promise.all(web.map(visible))
  const seen = web.filter((_, i) => flags[i])
  if (seen.length === 1) return seen[0]
  if (lastActive && !lastActive.isClosed()) return lastActive
  return web.at(-1) ?? pages.at(-1) ?? (await context.newPage())
}

const locatorFor = (page, target) => (typeof target === "string" ? page.locator(target) : target)

// Pink box with a label around the element for a moment before Claude acts,
// so the user sees what is about to happen. CSSOM only, so CSP doesn't mind.
async function drawHighlight(page, locator, label) {
  await locator.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {})
  const box = await locator.boundingBox({ timeout: 5000 }).catch(() => null)
  if (!box) return
  await page
    .evaluate(
      ({ box, label, ms }) => {
        document.getElementById("__dlt_hl")?.remove()
        const frame = document.createElement("div")
        frame.id = "__dlt_hl"
        Object.assign(frame.style, {
          position: "fixed",
          left: `${box.x - 5}px`,
          top: `${box.y - 5}px`,
          width: `${box.width + 10}px`,
          height: `${box.height + 10}px`,
          border: "3px solid #ff2d95",
          borderRadius: "6px",
          boxShadow: "0 0 0 5px rgba(255,45,149,.25)",
          boxSizing: "border-box",
          zIndex: "2147483647",
          pointerEvents: "none",
        })
        const tag = document.createElement("div")
        tag.textContent = label
        Object.assign(tag.style, {
          position: "absolute",
          left: "-3px",
          top: box.y < 34 ? `${box.height + 10}px` : "-27px",
          background: "#ff2d95",
          color: "#fff",
          font: "600 12px/1 -apple-system, system-ui, sans-serif",
          padding: "6px 8px",
          borderRadius: "4px",
          whiteSpace: "nowrap",
          pointerEvents: "none",
        })
        frame.appendChild(tag)
        document.documentElement.appendChild(frame)
        setTimeout(() => frame.remove(), ms + 1500)
      },
      { box, label, ms: cfg.highlightMs },
    )
    .catch(() => {})
  await page.waitForTimeout(cfg.highlightMs)
}

async function act(target, label, action, opts = {}) {
  const page = await currentPage()
  const locator = locatorFor(page, target)
  await drawHighlight(page, locator, label)
  await action(locator, page)
  await page.waitForTimeout(opts.settle ?? 800) // let the pushes land before we look
  return { done: label, target: String(target), url: clean(page.url()) }
}

const helpers = {
  context,
  mark: async (label) => {
    step = label
    write({ kind: "mark", label })
    await snapshot().catch((error) => write({ kind: "note", text: `state failed: ${error}` }))
    return { step: label, seq }
  },
  click: async (target, opts = {}) => {
    const { label = "Claude: click", settle, ...clickOpts } = opts
    return act(
      target,
      label,
      async (locator, page) => {
        // mailto:/tel: would open another app: let the site's click listeners
        // run, then cancel the default in the last (window, bubble) listener.
        const href = await locator.evaluate((el) => el.closest("a")?.getAttribute("href") ?? "", null, { timeout: 5000 }).catch(() => "")
        if (/^(mailto|tel|sms):/i.test(href)) await page.evaluate(() => window.addEventListener("click", (e) => e.preventDefault(), { once: true }))
        await locator.click({ timeout: 15000, ...clickOpts })
      },
      { settle },
    )
  },
  fill: (target, value, opts = {}) => act(target, opts.label ?? "Claude: type", (l) => l.fill(String(value), { timeout: 15000 }), opts),
  press: (target, key, opts = {}) => act(target, opts.label ?? `Claude: ${key}`, (l) => l.press(key, { timeout: 15000 }), opts),
  select: (target, value, opts = {}) => act(target, opts.label ?? "Claude: select", (l) => l.selectOption(value, { timeout: 15000 }), opts),
  check: (target, opts = {}) => act(target, opts.label ?? "Claude: tick", (l) => l.check({ timeout: 15000 }), opts),
  hover: (target, opts = {}) => act(target, opts.label ?? "Claude: hover", (l) => l.hover({ timeout: 15000 }), opts),
  highlight: async (target, label = "Claude") => {
    const page = await currentPage()
    await drawHighlight(page, locatorFor(page, target), label)
    return { highlighted: String(target) }
  },
  go: async (url) => {
    const page = await currentPage()
    try {
      await page.goto(url, { waitUntil: "domcontentloaded", timeout: 30000 })
    } catch (error) {
      return { url: clean(page.url()), note: `still loading or waiting for a sign-in dialog: ${String(error).split("\n")[0]}` }
    }
    await page.waitForTimeout(800)
    return { url: clean(page.url()), title: await page.title().catch(() => "") }
  },
  // What Claude reads to find elements: the page's accessibility tree.
  look: async ({ max = 15000 } = {}) => {
    const page = await currentPage()
    const tree = await page.locator("body").ariaSnapshot({ timeout: 8000 })
    return {
      url: clean(page.url()),
      title: await page.title().catch(() => ""),
      aria: tree.length > max ? tree.slice(0, max) + `\n… ${tree.length - max} more characters: look({max: ${tree.length}})` : tree,
    }
  },
  shot: async (name = "shot") => {
    const page = await currentPage()
    fs.mkdirSync(cfg.shotsDir, { recursive: true })
    const file = path.join(cfg.shotsDir, `${String(seq).padStart(4, "0")}-${name.replace(/[^a-z0-9-]+/gi, "-")}.png`)
    await page.screenshot({ path: file })
    return file
  },
  state: () => snapshot(),
  wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  currentPage,
}

// Consent mode as GTM sees it, the CMP's own state, GTM status, cookie names.
async function snapshot() {
  const page = await currentPage()
  const url = page.url()
  if (!isApp(url)) {
    write({ kind: "state", note: `not on the client's site (${/^https?:/.test(url) ? new URL(url).host : url})` })
    return null
  }
  const data = await Promise.race([
    page.evaluate((names) => {
      const out = {}
      const ics = window.google_tag_data?.ics?.entries
      if (ics) {
        out.consent = {}
        for (const key of Object.keys(ics)) out.consent[key] = { default: ics[key]?.default, update: ics[key]?.update }
      }
      const cmp = {}
      const cb = window.Cookiebot
      if (cb) cmp.cookiebot = cb.consent ? { responded: cb.hasResponse, necessary: cb.consent.necessary, preferences: cb.consent.preferences, statistics: cb.consent.statistics, marketing: cb.consent.marketing } : "loaded"
      if (typeof window.OnetrustActiveGroups === "string") cmp.onetrust = window.OnetrustActiveGroups
      if (window.CookieFirst) cmp.cookiefirst = window.CookieFirst.consent ?? "loaded"
      if (window.Didomi) cmp.didomi = "loaded"
      if (window.UC_UI) cmp.usercentrics = "loaded"
      if (window.axeptioSDK || window.__axeptioSDK) cmp.axeptio = "loaded"
      if (window._hsp) cmp.hubspot = "loaded"
      if (window._iub) cmp.iubenda = "loaded"
      out.cmp = cmp
      const gtm = window.google_tag_manager
      out.gtm = { loaded: !!gtm, containers: Object.keys(gtm ?? {}).filter((k) => /^(GTM|G|AW|DC|GT)-/.test(k)) }
      out.dataLayer = names.map((name) => {
        const layer = window[name]
        return {
          name,
          length: Array.isArray(layer) ? layer.length : null,
          gtmEvents: Array.isArray(layer) ? layer.map((e) => e?.event).filter((e) => /^gtm\.(js|dom|load)$/.test(e)) : [],
        }
      })
      return out
    }, cfg.dataLayerNames),
    new Promise((_, reject) => setTimeout(() => reject(new Error("page busy")), 4000)),
  ])
  const cookies = (await context.cookies([url])).map((cookie) => cookie.name).sort()
  const record = { kind: "state", url: clean(url), ...data, cookies }
  write(record)
  return record
}

// ---------- control endpoint ----------

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor
async function run(body) {
  const page = await currentPage()
  const fn = new AsyncFunction("page", ...Object.keys(helpers), body)
  return fn(page, ...Object.values(helpers))
}

const reply = (res, code, value) => res.writeHead(code, { "content-type": "application/json" }).end(JSON.stringify(value) + "\n")
http
  .createServer((req, res) => {
    if (req.headers["x-token"] !== cfg.token) return reply(res, 403, { ok: false, error: "bad token" })
    if (req.method === "GET" && req.url === "/health") return reply(res, 200, { ok: true, recording: cfg.recording, seq, step, pid: process.pid })
    let body = ""
    req.on("data", (chunk) => (body += chunk))
    req.on("end", async () => {
      try {
        if (req.url === "/run") return reply(res, 200, { ok: true, result: await run(body) })
        if (req.url === "/stop") {
          write({ kind: "note", text: "recorder stopped" })
          reply(res, 200, { ok: true })
          return setTimeout(() => process.exit(0), 100)
        }
        if (req.url === "/close") {
          write({ kind: "note", text: "recorder stopped, test Chrome closed" })
          const session = await browser.newBrowserCDPSession()
          await session.send("Browser.close").catch(() => {})
          reply(res, 200, { ok: true })
          return setTimeout(() => process.exit(0), 100)
        }
        reply(res, 404, { ok: false, error: "unknown" })
      } catch (error) {
        reply(res, 500, { ok: false, error: String(error?.message ?? error) })
      }
    })
  })
  .listen(cfg.controlPort, "127.0.0.1")

browser.on("disconnected", () => {
  write({ kind: "note", text: "test Chrome closed" })
  process.exit(0)
})
process.on("SIGTERM", () => process.exit(0))

write({ kind: "note", text: `recorder attached (${cfg.client}: ${cfg.domains.join(", ")})` })
const appOpen = context.pages().some((p) => isApp(p.url()))
if (appOpen) write({ kind: "note", text: "a client page was already open: reload it to record that page from the start" })
else if (cfg.startUrl) {
  const first = context.pages()[0] ?? (await context.newPage())
  first.goto(cfg.startUrl).catch((error) => write({ kind: "note", text: `start page: ${String(error).split("\n")[0]}` }))
}
