---
name: dl-testing
description: Test a website's dataLayer in tandem with the user. Claude writes the test plan first, opens a visible, recorded Chrome next to the editor, and Claude and the user take turns in it (Claude clicks with a highlight; the user does sign-ins, personal data and payments). Every dataLayer push, GA4 / server-side GTM / ad-platform hit, consent state and CSP violation is recorded and compared with the developer's task and the DL spec; the test ends with a summary of what works, what needs fixing and questions for the developers. Use whenever the user wants to test, QA, verify or check a dataLayer or tracking implementation, a developer's tracking task, events on staging or production, or continue testing a client.
---

# dataLayer testing in tandem

This skill's folder is the kit: the CLI is `dlt` in this folder (also on PATH if the user linked it; see README.md "Install"). Run `dlt help` once per session. User data (settings, known clients, state) lives in `~/.dl-testing/`, never in this folder.
Give the user absolute paths. Requires Node.js 20+ and Google Chrome on the same machine.

## 1. Context first

1. Identify the client and the task. `dlt clients` lists clients tested before.
2. Known client: read `<testing folder>/TESTING-INDEX.md` (environments, accounts, pitfalls, history) and the context documents it links. Read earlier test logs for the same area.
3. Read the developer's task (from the user's task tracker if a tool for it is connected, or ask the user for it), the DL spec sections in scope, and the developer's or QA's notes. If the code is available, check that the change is deployed where you will test.

## 2. Create the test and the plan

`dlt new <client> "<title>"`. A new folder every time; never reuse one.
- Exit 2 (only similar folder names) or 3 (no folder found): ask the user where the client's folder is or should be, then rerun with `--folder <dir>`. Never guess.
- First test of a client: fill `<testing folder>/client.json` (`domains`, `startUrl`, `sgtmHosts`, `dataLayerNames`) and the context sections of `TESTING-INDEX.md`; ask the user for what you can't find.

Fill `TEST-LOG.md` **before any testing**: the header table, section 1 (scope from the task and spec), section 2 (pre-checks), section 3 (plan: one row per scenario, **Who** = Claude or you, the expected result taken from the spec). Show the plan to the user and agree on it.

## 3. Run

1. `dlt start`. Tell the user: the test Chrome opens on the right half of the screen; open `TEST-LOG.md` in preview; run `dlt feed` once in a terminal for the live feed.
2. Pre-checks as step T0: GTM loads (`gtm.load` in `dlt show`), the consent state at the start, the CSP policy and any violations on load, where hits go.
3. For each test case:
   - `dlt mark "T3 <scenario> (Claude|you)"` before anything happens.
   - **Claude's step:** `dlt look` to find elements, then act, e.g. `dlt run 'await click(page.getByRole("button", {name: "Add to cart"}))'` (also `fill`, `press`, `select`, `check`, `go`). Every click and input is highlighted in the page first.
   - **The user's step:** say exactly what to do in the window and to tell you when it's done. Wait. Never ask for, type or store passwords, payment details or basic-auth credentials: the user types them.
   - `dlt show` → compare pushes, hits, consent and CSP with the expected result → write the case in `TEST-LOG.md` (steps, expected, recorded with `#seq` references, verdict ✅ ❌ ⚠️) and update the plan's Result column.
   - **Show the pushes in the case itself:** paste every push the case tests, in full, with `dlt md <seq …>` (or `dlt md --event <name>`). Add the matching hit (e.g. what GA4 received) when the verdict depends on it. The reader must see the push next to the verdict, not only a `#seq` reference.
   - The user may click on their own too: read the timeline before assuming a step was yours.
4. `mailto:`/`tel:` links are safe with `click()`: the default is cancelled after the site's own listeners ran.

## 4. Close

1. `dlt render` → `recordings/recording.md`. Use its Consent, CSP, Problems and Personal data sections for TEST-LOG section 5.
2. Write the Summary at the top of `TEST-LOG.md`: **Works**, **Needs fixing** (finding, `#seq` evidence, what the spec says), **Questions for the developers** (what should happen, not how to code it).
3. Update the client's `TESTING-INDEX.md`: the history row (result, open points) and anything learned about the setup. Update any client context document it links, if the user keeps one.
4. `dlt stop` (`--close` when the user is done with the window).

## Troubleshooting

- `dlt start` says another profile's Chrome is open: `dlt stop --close`, then start again.
- No `gtm.dom`/`gtm.load`: GTM is blocked (an extension in the test profile, CSP, a consent gate). Report it and ask the user how to proceed.
- "strict mode violation" on a click: the selector matched several elements; narrow it (role + name).
- A platform's hits are missing from the report: add a rule in `lib/vendors.mjs`.
