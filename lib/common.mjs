// Shared paths, config and small helpers for the dl-testing kit.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"

// The kit's code (this repo) holds no user data. Everything personal lives
// in DLT_HOME (default ~/.dl-testing): config.json, clients.json, state/.
export const KIT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const DLT_HOME = process.env.DLT_HOME ?? path.join(os.homedir(), ".dl-testing")
export const STATE_DIR = process.env.DLT_STATE_DIR ?? path.join(DLT_HOME, "state")
export const REGISTRY = process.env.DLT_REGISTRY ?? path.join(DLT_HOME, "clients.json")
export const USER_CONFIG = path.join(DLT_HOME, "config.json")
export const CURRENT = path.join(STATE_DIR, "current.json")
export const RUNTIME = path.join(STATE_DIR, "runtime.json")

export function readJson(file, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"))
  } catch {
    return fallback
  }
}
export function writeJson(file, value, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", mode ? { mode } : undefined)
}

const DEFAULTS = {
  searchRoots: ["~/Desktop", "~/Documents"], // where client folders are looked for
  cdpPort: 9222, // test Chrome's debugging port
  controlPort: 9333, // the recorder's local control endpoint
  highlightMs: 900, // how long the pink box shows before Claude acts
  window: "right", // where the test Chrome opens: right | left | full | none (macOS)
}
export const CONFIG = { ...DEFAULTS, ...readJson(USER_CONFIG, {}) }

export const expandHome = (p) => (p?.startsWith("~") ? path.join(os.homedir(), p.slice(1)) : p)

// "Prague Ranger" and "prague-ranger" are the same client.
export function normalize(name) {
  return name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
}
export function slugify(text) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/, "")
}
export const today = () => new Date().toLocaleDateString("sv-SE") // YYYY-MM-DD, local time

// Client settings (testing/client.json) overlaid with the test's own test.json.
export function effectiveConfig(testDir) {
  const test = readJson(path.join(testDir, "test.json"))
  if (!test) throw new Error(`not a test folder (no test.json): ${testDir}`)
  const testingDir = path.dirname(testDir)
  const client = readJson(path.join(testingDir, "client.json"), {})
  const merged = { ...client, ...test }
  const profile = expandHome(merged.profile ?? "chrome-profile")
  return {
    client: merged.client ?? client.client ?? path.basename(path.dirname(testingDir)),
    title: merged.title ?? path.basename(testDir),
    testDir,
    testingDir,
    domains: merged.domains ?? [],
    startUrl: merged.startUrl ?? null,
    dataLayerNames: merged.dataLayerNames ?? ["dataLayer"],
    sgtmHosts: merged.sgtmHosts ?? [],
    redactParams: merged.redactParams ?? [],
    profile: path.isAbsolute(profile) ? profile : path.join(testingDir, profile),
    recording: path.join(testDir, "recordings", "recording.jsonl"),
    shotsDir: path.join(testDir, "recordings", "shots"),
    cdpPort: merged.cdpPort ?? CONFIG.cdpPort ?? 9222,
    controlPort: merged.controlPort ?? CONFIG.controlPort ?? 9333,
    highlightMs: merged.highlightMs ?? CONFIG.highlightMs ?? 900,
    window: merged.window ?? CONFIG.window ?? "right",
  }
}

export function readRecords(file) {
  if (!fs.existsSync(file)) return []
  const out = []
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line) continue
    try {
      out.push(JSON.parse(line))
    } catch {
      /* a half-written last line */
    }
  }
  return out
}
