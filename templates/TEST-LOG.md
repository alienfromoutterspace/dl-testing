# DL test: {{title}}

| | |
| :--- | :--- |
| **Client** | {{client}} |
| **Date** | {{date}} |
| **Task** | _what the developer was asked to do: ticket / Asana link, date_ |
| **Spec** | _DL spec file(s) and the sections in scope, with version or date_ |
| **Implementation** | _MR / commit / release; how we know it is on the tested environment_ |
| **Environment** | {{startUrl}} · domains {{domains}} · _GTM container + version, GA4 ID, sGTM host, CMP_ |
| **Recording** | `{{testDir}}/recordings/recording.jsonl`, rendered `recording.md` next to it. "#" below = `seq` in the recording |
| **Browser** | test Chrome window, profile `{{profile}}` |
| **Accounts** | _test accounts used (never passwords)_ |

Verdicts: ✅ as specified · ❌ differs from the spec · ⚠️ works, worth a note · ⏳ not tested yet · — not testable here
Who: **Claude** acts in the test window · **you** act by hand (sign-in, forms with personal data, payment)

---

## Summary

_Written at the end._

### Works

### Needs fixing

| # | Finding | Evidence | Spec says |
| :--- | :--- | :--- | :--- |

### Questions for the developers

1.

---

## 1. Scope and sources

- **Task:** _the developer's assignment, condensed. What exactly should be pushed, when, with which values._
- **Spec sections in scope:**
- **Developer's notes / QA notes:**
- **Out of scope:**

## 2. Pre-checks

| Check | Result |
| :--- | :--- |
| Implementation is on the tested environment | ⏳ |
| GTM loads (`gtm.js`, `gtm.dom`, `gtm.load` in the dataLayer) | ⏳ |
| Consent at the start (CMP shown? consent mode default?) | ⏳ |
| CSP on the client's pages (policy, report-only?, violations on load) | ⏳ |
| Where hits go (GA4 direct or via sGTM, other vendors) | ⏳ |

## 3. Test plan

| # | Scenario | Who | Expected (spec) | Result |
| :--- | :--- | :--- | :--- | :--- |
| T1 | | Claude | | ⏳ |
| T2 | | you | | ⏳ |

## 4. Test cases

### T1 — _scenario_ (Claude) ⏳

**Steps:**
**Expected:**
**Recorded:** _#seq refs: pushes, hits, consent state_
**Verdict:**

**Pushes** _(the tested pushes in full: `dlt md <seq>`; plus the hit when the verdict depends on it)_:

## 5. Consent and CSP

_Consent mode commands and states per step, cookies before/after consent, gcs/gcd on hits; CSP policy and any violations. From `recording.md` → Consent / Content Security Policy._

## 6. Notes
