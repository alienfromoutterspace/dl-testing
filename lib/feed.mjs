// Live feed: one line per record as it is written. Runs in a VS Code
// terminal and follows whichever test is current (switches by itself when
// a new test starts).
import fs from "node:fs"
import { CURRENT, effectiveConfig, readJson } from "./common.mjs"
import { c, headline, statusText } from "./format.mjs"

export async function runFeed({ all = false, wide = false } = {}) {
  let file = null
  let offset = 0
  let buffer = ""
  const kinds = new Map() // rid → kind, to show failed hits only
  const width = () => (wide ? Infinity : (process.stdout.columns ?? 160))

  const print = (r) => {
    if (r.kind === "status") {
      // Only problems: blocked or failed hits and loads.
      if (r.failed || r.status >= 400) console.log(`${" ".repeat(15)}${c.red("↳")} ${statusText(r)} ${c.dim(kinds.get(r.rid) ?? "")}`)
      return
    }
    if (r.rid) kinds.set(r.rid, `${r.vendor} ${r.event ?? r.id ?? ""}`)
    if (r.kind === "push" && /^gtm\.(scrollDepth|timer|elementVisibility)$/.test(r.data?.event ?? "")) return
    console.log(headline(r, width()))
  }

  const tick = () => {
    const cur = readJson(CURRENT)
    let target = null
    try {
      target = cur?.testDir ? effectiveConfig(cur.testDir).recording : null
    } catch {
      target = null
    }
    if (target !== file) {
      file = target
      buffer = ""
      kinds.clear()
      console.log(c.bold(c.cyan(`\n▶ ${file ?? "no current test"}`)))
      offset = file && fs.existsSync(file) && !all ? fs.statSync(file).size : 0
      if (file && fs.existsSync(file) && !all) {
        // Show the last few records for context.
        const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean).slice(-8)
        for (const line of lines) {
          try {
            print(JSON.parse(line))
          } catch {
            /* skip */
          }
        }
      }
    }
    if (!file || !fs.existsSync(file)) return
    const size = fs.statSync(file).size
    if (size < offset) offset = 0
    if (size === offset) return
    const fd = fs.openSync(file, "r")
    const chunk = Buffer.alloc(size - offset)
    fs.readSync(fd, chunk, 0, chunk.length, offset)
    fs.closeSync(fd)
    offset = size
    buffer += chunk.toString("utf8")
    const lines = buffer.split("\n")
    buffer = lines.pop()
    for (const line of lines) {
      if (!line) continue
      try {
        print(JSON.parse(line))
      } catch {
        /* skip */
      }
    }
  }

  console.log(c.dim("dlt feed: Ctrl+C to quit. Pushes green, consent yellow, hits magenta, CSP and errors red."))
  tick()
  setInterval(tick, 400)
  await new Promise(() => {})
}
