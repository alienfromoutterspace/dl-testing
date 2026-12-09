# dl-testing

A [Claude Code](https://claude.com/claude-code) skill for testing a website's dataLayer together with Claude.

You split the screen: Claude Code on one half, a Chrome window on the other. Claude writes a test plan from the developer's task and your DL spec, then you go through it step by step. Claude clicks and types in the window, and each action is highlighted first so you can follow along. You take over for sign-ins, forms with personal data and payments. Everything that happens is recorded in one timeline. Claude compares each step with the spec and finishes with a summary: what works, what needs fixing, and questions for the developers.

![Claude highlights the element before it clicks](docs/highlight.png)

## What gets recorded

| | |
| :--- | :--- |
| **dataLayer** | every `dataLayer.push` at the moment it happens, including pushes fired right before a redirect, `gtag('consent', …)` calls and entries already in the array before GTM loads |
| **Pages** | every page load and SPA URL change |
| **Hits** | GA4 with all parameters decoded (event parameters, user properties, items, `gcs`/`gcd` consent), sent directly or through server-side GTM; Google Ads, Floodlight, Meta, TikTok, Microsoft UET, LinkedIn, X, Reddit, Pinterest, Snap, Seznam, PostHog, Dub; anything sent to your sGTM hosts. Each hit's response code, or why it was blocked |
| **Consent** | at every step: consent mode state as Google tags see it, the CMP's own state (Cookiebot, OneTrust, CookieFirst; others detected), tracking cookies present |
| **CSP** | the Content-Security-Policy and every violation (enforced and report-only), with notes on what matters for GTM |
| **Scripts and errors** | GTM / gtag containers, pixels and CMP scripts loaded; uncaught JavaScript errors |

The report (`recording.md`) shows each step's timeline, consent per step and per hit, CSP, hits per platform, failed requests, a scan for plain e-mail addresses, and every push in full.

## Requirements

- Claude Code (terminal, VS Code or JetBrains extension, or the desktop app) on your own machine. Claude.ai's skill upload doesn't work: the skill needs a local browser.
- Node.js 20 or newer
- Google Chrome
- macOS. Linux and Windows should work, but they're untested, and the window isn't placed automatically there.

## Install

```bash
git clone https://github.com/alienfromoutterspace/dl-testing.git ~/.claude/skills/dl-testing
cd ~/.claude/skills/dl-testing
npm install
mkdir -p ~/.local/bin && ln -sf "$PWD/dlt" ~/.local/bin/dlt   # optional: `dlt` on your PATH
```

Restart Claude Code. The skill loads whenever you ask Claude to test a dataLayer.

Optional settings go in `~/.dl-testing/config.json`:

```json
{
  "searchRoots": ["~/Desktop", "~/Documents"],
  "window": "right",
  "highlightMs": 900
}
```

`searchRoots` are the folders where your client folders live.

## How a test runs

1. **You:** "Let's test the checkout events for Acme. The task is …, the spec is …"
2. **Claude** runs `dlt new acme "checkout events"`. If you have a folder named after the client in a search root, the test goes into `<that folder>/testing/`. If not, Claude asks you where.
3. **Claude** writes the plan into `TEST-LOG.md`: scope, pre-checks, and scenarios marked *Claude* or *you*, each with the expected result from the spec.
4. **Claude** runs `dlt start`, and Chrome opens on the right half of the screen. Run `dlt feed` in a terminal to watch pushes and hits live.
5. **Step by step:** Claude marks the step, acts or asks you to act, reads what was recorded and writes the verdict, with the tested pushes in full under it (`dlt md`).
6. **Claude** runs `dlt render` and writes the summary, then updates the client's `TESTING-INDEX.md` history.

```
<client folder>/testing/
  TESTING-INDEX.md        context, environments, test accounts, pitfalls, every test so far
  client.json             domains, start URL, sGTM hosts, dataLayer name(s), Chrome profile
  chrome-profile/         the client's own Chrome profile (sign-ins survive between tests)
  2026-12-10-checkout-events/
    TEST-LOG.md           plan → steps → verdicts → summary
    recordings/
      recording.jsonl     raw timeline
      recording.md        rendered report
      shots/              screenshots
```

## Commands

| Command | |
| :--- | :--- |
| `dlt new <client> "<title>" [--folder dir] [--domain a.com] [--url …]` | new test folder and test log; becomes current |
| `dlt use <test folder \| client>` | continue an older test |
| `dlt start [url]` / `dlt stop [--close]` | open the test Chrome and record / stop (and close) |
| `dlt mark "T3 checkout (you)"` | start a step; records a consent, CMP, GTM and cookie snapshot |
| `dlt run '<js>'` | act in the page: `click(t)`, `fill(t, v)`, `press`, `select`, `check`, `hover`, `go(url)`, `look()`, `shot()`, `state()` |
| `dlt look` / `dlt shot` | the page's accessibility tree / a screenshot |
| `dlt show [--step T3] [--from N]` | the current step's records in full |
| `dlt md <seq …> \| --event add_to_cart` | records as markdown blocks for the test log: pushes as full JSON, GA4 hits decoded |
| `dlt feed` | live feed in a terminal |
| `dlt render` | the report |
| `dlt status` / `dlt clients` | what's running / known clients |

## Privacy

- **The test browser is separate:** it has its own profile per client, so your everyday Chrome isn't touched.
- **Secrets are hidden:** URL parameters like `token`, `code` and `state` (and any you add as `redactParams`) are written as `[redacted]`.
- **Pushes are stored exactly as sent,** because finding personal data in them is part of the test. Recordings stay in the client's folder on your machine.
- **Credentials stay with you:** Claude never asks for or types passwords, payment details or basic-auth credentials. You type them in the window.
- **Nothing is installed in the browser:** the recorder hooks in through Chrome's debugging port, which listens only on your machine.

## Limits

- Only the main page of each tab is recorded. Pushes inside iframes aren't; their hits are.
- Other sites (payment gateways, Google sign-in) are recorded as an address only.
- The `gcd` consent letters are decoded with the community-documented mapping, since Google doesn't publish it.
- One test Chrome at a time.
- Need a test-specific automatic check? Put it in `<test>/checks.mjs` (`export default (records) => markdown`) and `dlt render` adds it to the report.

## License

MIT
