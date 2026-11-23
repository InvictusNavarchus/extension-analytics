# ext-telemetry: design

Status: draft, 2026-11-24. Nothing is implemented yet.

Privacy-respecting usage analytics shared by my browser extensions. A small client
library sends anonymous events to a Cloudflare Worker, which stores them in D1.

## 1. Goals

- Know whether people **actually use** an extension. Store "active user" numbers
  count installed copies, not use: a long-broken extension of mine still showed
  hundreds of active users.
- Know **which features** are used, to decide what to keep, fix or remove.
- Notice when an extension **breaks** (e.g. a site changes its API) before users
  report it.
- Reuse one library and one backend across all my WXT extensions
  (cookie-swapper, gemini-history-manager, timestamp-injector,
  udemy-transcript-downloader).

Non-goals: per-user histories, retention cohorts, marketing attribution,
demographics.

## 2. Data rules

Every field must pass all of these:

1. **No identifiers.** No user, install or session ID. No IP address stored or
   logged. No content from the sites the extension works on (URLs, titles, IDs,
   text).
2. **Low cardinality.** Values come from a fixed set or are bucketed. No free
   text, no raw error messages or stack traces.
3. **Tied to a decision.** Each event or property answers a question that could
   change what I build. If none comes to mind, don't collect it.
4. **Consent first.** Nothing is sent unless the user has allowed it (see §7).
   Declining is never reported either.

## 3. Architecture

```
extension page / content script
        │  track('event', props)          (runtime message)
        ▼
extension background
        │  consent check, common fields,
        │  daily `active` dedupe, dev no-op
        │  fetch POST (keepalive, fire-and-forget)
        ▼
Cloudflare Worker  POST /e
        │  validate envelope, set ts, drop IP
        ▼
D1  `events` table
```

- All network traffic leaves from the background, never from content scripts:
  a content script's request can be caught by the host page's CORS and CSP
  rules, and the background is the single place for consent and dedupe.
- No queue, no retries. A lost event is acceptable; a persistent local queue is
  complexity this doesn't need.

## 4. Data model (D1)

One database, one table. Extensions are told apart by the `app` column.

```sql
CREATE TABLE events (
  id            INTEGER PRIMARY KEY,
  ts            INTEGER NOT NULL,  -- unix ms, set by the Worker on receipt
  app           TEXT    NOT NULL,  -- e.g. 'udemy-transcript-downloader'
  event         TEXT    NOT NULL,  -- e.g. 'active', 'download_started'
  version       TEXT    NOT NULL,  -- extension version
  browser       TEXT    NOT NULL,  -- chrome | edge | brave | opera | firefox | other
  browser_major INTEGER,           -- major version only
  os            TEXT    NOT NULL,  -- runtime.getPlatformInfo().os
  install_type  TEXT,              -- normal | development | sideload | admin | other
  ui_lang       TEXT,              -- primary language subtag only: 'en', not 'en-GB'
  props         TEXT               -- JSON object, event-specific, flat
);
CREATE INDEX events_app_event_ts ON events (app, event, ts);
```

Example queries:

```sql
-- Real daily active users of one extension, excluding unpacked/dev installs
SELECT date(ts / 1000, 'unixepoch') AS day, COUNT(*)
FROM events
WHERE app = 'udemy-transcript-downloader' AND event = 'active'
  AND install_type = 'normal'
GROUP BY day;

-- Caption languages chosen
SELECT json_extract(props, '$.caption_lang') AS lang, COUNT(*)
FROM events
WHERE app = 'udemy-transcript-downloader' AND event = 'download_started'
GROUP BY lang;

-- Which events exist, per app
SELECT app, event, COUNT(*) FROM events GROUP BY app, event ORDER BY app, event;
```

Why each column exists:

| Column | Question it answers |
| --- | --- |
| `ts` | When; trends, before/after a release, time between related events |
| `version` | Did a release break or fix something; how fast people update |
| `browser` | The Chrome build also runs on Edge, Brave and Opera; Edge has its own store |
| `browser_major` | Which `strict_min_version` is safe; when old-version workarounds can go |
| `os` | Platform-specific bugs (e.g. Windows filename rules) |
| `install_type` | Separates real store installs from my own dev and GitHub manual installs |
| `ui_lang` | Whether translating the UI is worth it |

## 5. Wire format and Worker validation

Request body (`POST /e`, `Content-Type: application/json`):

```json
{
  "app": "udemy-transcript-downloader",
  "event": "download_started",
  "version": "0.3.0",
  "browser": "chrome",
  "browser_major": 141,
  "os": "win",
  "install_type": "normal",
  "ui_lang": "en",
  "props": { "caption_lang": "en", "lectures": "51-200" }
}
```

The Worker validates only the **generic envelope**, so adding an event to an
extension never requires redeploying the Worker. Event-specific correctness is
enforced by TypeScript types in each extension (§6).

| Field | Rule |
| --- | --- |
| body | ≤ 2 KB, valid JSON object |
| `app` | in the Worker's `KNOWN_APPS` list (config var) |
| `event` | `^[a-z][a-z0-9_]{0,39}$` |
| `version` | ≤ 20 chars, `^[0-9A-Za-z.+-]+$` |
| `browser`, `os`, `install_type` | in their fixed sets; unknown → `other` |
| `browser_major` | integer 1–999 or absent |
| `ui_lang` | `^[a-z]{2,3}$` or absent |
| `props` | flat object, ≤ 10 keys, keys `^[a-z][a-z0-9_]{0,29}$`, values: string ≤ 40 chars, finite number, or boolean |

Responses: `204` on success, `400` on invalid input, `204` with the event
dropped if D1 refuses (e.g. free-tier daily limit hit).

The Worker:

- Sets `ts` itself. Client clocks are not trusted; since events are sent
  immediately, receipt time is close enough to event time.
- Never stores or logs the IP address or the `Origin` header. **Trap:** in
  Firefox, an extension's origin is `moz-extension://<uuid>` with a random UUID
  per installation, so the `Origin` header is effectively an install ID.
- Answers CORS with `Access-Control-Allow-Origin: *`. Extension origins can't
  be allowlisted (Firefox's are random per install), and the data is
  write-only, so a wildcard is safe. Because of this, extensions need no extra
  host permission.
- Rate limiting is deferred; add Cloudflare's rate-limiting binding if spam
  appears.

D1 free plan (checked 2026-11-24, Cloudflare pricing page updated 2026-10-30):
100,000 rows written/day, 5 million rows read/day, 5 GB storage. Since
2026-09-01, exceeding a daily limit makes queries fail until 00:00 UTC. The
index costs one extra written row per insert, so the effective budget is about
50,000 events/day: far above expected volume.

## 6. Client library

No dependency on WXT. It takes the `browser` object as a parameter, so
extensions on different WXT versions (currently 0.20 and 0.21) can share it.

Sketch (names provisional):

```ts
// In each extension: the event catalog is a type
type Events = {
  download_started: { caption_lang: string; lectures: '1-50' | '51-200' | '200+' };
  paused: Record<string, never>;
  // ...
};

// background.ts
const telemetry = createTelemetryBackground({
  browser,
  app: 'udemy-transcript-downloader',
  endpoint: 'https://<worker>/e',
  build: import.meta.env.BROWSER,     // 'chrome' | 'firefox'
  enabled: !import.meta.env.DEV,      // dev builds send nothing...
  // endpointOverride: 'http://localhost:8787/e',  // ...unless pointed at `wrangler dev`
});
telemetry.listen();

// popup / content script
const track = createTracker<Events>(browser);
track('download_started', { caption_lang: 'en', lectures: '51-200' });
```

The background handler:

1. Drops the event if consent is missing (§7) or telemetry is disabled.
2. Adds the common fields: `app`, `version` (`runtime.getManifest()`),
   `browser` + `browser_major` (`navigator.userAgentData.brands` on Chromium,
   `runtime.getBrowserInfo()` on Firefox), `os` (`runtime.getPlatformInfo()`),
   `install_type` (`management.getSelf()`), `ui_lang` (`navigator.language`,
   primary subtag). These are computed once per background lifetime.
3. Sends `active` first if none was sent today (UTC date kept in
   `storage.local`), then the event.
4. `fetch` with `keepalive: true`; errors are swallowed.

### Built-in events

Sent by the library, with the same meaning in every app, so apps can be
compared:

| Event | When | Props |
| --- | --- | --- |
| `active` | At most once per UTC day, before the first tracked event of that day | app may attach a snapshot via a callback (e.g. `saved_courses` bucket) |
| `installed` | `runtime.onInstalled`, reason `install` | none |
| `updated` | `runtime.onInstalled`, reason `update` | `previous_version` |

Note: with opt-in consent, `installed` is usually lost on Chrome because the
user hasn't consented yet at install time. On Firefox, consent is given in the
install dialog, so it's kept.

## 7. Consent

| Browser | Mechanism |
| --- | --- |
| Firefox ≥ 140 desktop / ≥ 142 Android | Built-in data-collection consent. Manifest declares `data_collection_permissions: { required: ['none'], optional: ['technicalAndInteraction'] }`. The user toggles it in the install dialog; an extension can ask again with `permissions.request()` from a user action. Consent is read from `permissions.getAll()` (`data_collection` key). |
| Older Firefox | No `data_collection` key in `permissions.getAll()` → treated as no consent. Telemetry is simply off, so no custom consent screen is needed. |
| Chrome / Chromium | A boolean in `storage.local`, toggled in the extension's UI. Default depends on the opt-in/opt-out decision (§10). |

Policy facts (Mozilla docs read 2026-11-23; Extension Workshop pages were read
as summaries, MDN verbatim):

- `technicalAndInteraction` covers usage metrics and can only be `optional`,
  never `required`.
- New AMO submissions since 2025-11-03 must use the built-in consent system.
- Listings must say what data is collected and sent.

Each extension's README and store listing get a short disclosure, e.g.:

> With your permission, the extension sends anonymous usage events (which
> features are used, extension and browser version, OS, UI language) to help
> decide what to improve. No account, course, page, or personal information is
> sent, and no identifier links events to you. You can turn this off at any
> time in [where].

## 8. Responsibilities

| This repo | Each extension |
| --- | --- |
| Client library: `track`, background handler, consent check, built-in events | Its event catalog (a TypeScript type) |
| Worker + D1 migrations | `track()` calls at its interaction sites |
| Envelope validation | Consent toggle placement in its UI |
| | Manifest `data_collection_permissions` entry and `strict_min_version` |
| | README/store privacy disclosure, changelog entry |
| | Adding its `app` to the Worker's `KNOWN_APPS` |

## 9. Repository layout and distribution

```
ext-telemetry/
  design.md
  package.json      client library (root package)
  src/
  worker/           Cloudflare Worker: own package.json, wrangler config, migrations/
```

Extensions install the library as a git dependency pinned to a tag
(`github:<owner>/ext-telemetry#v0.1.0`). No npm publishing.

Rollout: build the library and Worker, integrate into
udemy-transcript-downloader only, adjust the API from real use, then add the
other extensions.

## 10. Decisions

Recorded with their reasons so they aren't re-argued.

| Decision | Reason |
| --- | --- |
| Own backend (Worker + D1), not Google Analytics or PostHog | GA is built for websites and is overkill; MV3 forbids remotely hosted code, ruling out drop-in scripts. Own backend means full control over what's stored and a one-sentence privacy policy. |
| Store "active users" not used as a usage signal | They count installed copies, not use (see §1). |
| One `events` table with an `app` column | A table per event or per extension means a migration for every addition. A database per extension adds setup and hits the free plan's 10-database cap. Event names are scoped by `app`; every query filters by it. |
| No event lookup table | Would require registering events before sending: brings back Worker-deploy coupling for no gain. |
| Worker checks the envelope only | Adding an event never needs a Worker deploy. Cost: a well-formed fake event can't be rejected. Acceptable for personal analytics. |
| Append-only, no updated rows | Updating a row needs an identity to find it. State snapshots ride on `active` instead. |
| No install/session ID | Only retention would need it; not worth turning anonymous counts into per-install histories. |
| **Exact timestamp (`ts`)** | Owner's choice over day granularity: more useful for analysis, costs little. Trade-off accepted: in a small user base, events seconds apart with the same browser/OS/language/version can be guessed to come from one person. Mitigated by having no IDs, no IP, and the primary language subtag only. |
| No demographics, no country | No decision depends on them; country would also move Firefox's declaration into personal data (`locationInfo`). Country can be added later, derived server-side, if translation becomes a question. |
| Library independent of WXT | Extensions are on different WXT versions. |

## 11. Open decisions

1. **What counts as `active`**: any tracked event (current design), or only
   events that represent real use (e.g. starting a download, not just opening
   the popup)? Could be a per-app list of "activating" events.
2. **Chrome: opt-in or opt-out.** Opt-out gives much more complete data; opt-in
   matches the "sends nothing without consent" stance and Firefox.
3. **Repository name** (`ext-telemetry` is a placeholder).
4. **Firefox `strict_min_version`**: require 140/142, or rely on telemetry being
   off on older versions (current design).

## 12. To verify before implementing

- [ ] Firefox Add-on Policies taking effect 2026-12-01 (preview not yet read).
- [ ] Whether the `technicalAndInteraction` toggle in Firefox's install dialog
      starts on or off.
- [ ] Exact argument shape of `permissions.request()` for data collection.
- [ ] Chrome Web Store policy for usage analytics: opt-in vs opt-out, privacy
      practices form, privacy policy URL requirement.
- [ ] Whether Workers Logs / observability record client IPs or headers, and
      how to turn that off for this Worker.
- [ ] Whether Firefox sends `Origin: moz-extension://<uuid>` on these requests
      (must not be logged either way).
- [ ] `management.getSelf()` works without the `management` permission in
      Chrome and Firefox.
- [ ] What `navigator.userAgentData.brands` reports in Brave and Opera (Brave
      may report plain Chromium).
- [ ] Bun support for git dependencies pinned to a tag.

## Appendix A: first integration (udemy-transcript-downloader)

Prerequisite, in that repo and independent of telemetry: response-shape checks
in `src/utils/udemy-api.ts`. Today a changed API response silently becomes "no
captions" for every lecture, so breakage would look like success. Checking the
response envelope (`_class`, `asset._class`, `asset.id`, as seen in
`test/fixtures/`) and throwing errors with a fixed code makes `error_kind`
meaningful.

Event catalog (draft):

| Event | Props |
| --- | --- |
| `download_started` | `caption_lang`, `lectures` bucket (`1-50`, `51-200`, `200+`) |
| `download_completed` | `duration` bucket (`<1m`, `1-5m`, `5m+`), `no_transcript` share bucket (`0%`, `<50%`, `50-99%`, `100%`) |
| `download_failed` | `error_kind`: `network`, `http_4xx_auth`, `http_404`, `http_429`, `http_5xx`, `course_id_dom`, `curriculum_shape`, `captions_shape`, `vtt_parse` |
| `language_changed` | `caption_lang` |
| `paused` | none |
| `resumed` | `after_restart` (boolean) |
| `retry_failed` | none |
| `zip_resaved` | none |
| `course_deleted` | none |
| `help_opened` | none |
| `welcome_viewed` | none |
| `active` snapshot | `saved_courses` bucket (`0`, `1-5`, `6+`) |

A sudden rise in `no_transcript = 100%` across users is the fallback signal for
API changes that the shape checks don't catch.
