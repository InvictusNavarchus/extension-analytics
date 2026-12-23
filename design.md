# Extension Analytics: design

Status: agreed 2026-12-22. The Worker is built but not deployed; the client isn't started. Replaces the 2026-11-24 draft (then named
`ext-telemetry`); §12 lists what changed and why.

Opt-in usage data from my browser extensions. Each extension sends events to one
Cloudflare Worker, which stores them in D1. The same Worker serves the privacy pages.

Two pieces of work are built against this document, in separate sessions:

- **The Worker**: this repository (§3 to §8, build steps in §10).
- **The first client**: `../udemy-transcript-downloader` (§9).

§3 to §5 are the contract between them. Change it here first, then in the code.

## 1. Goals

- Know whether people **actually use** an extension. Store user counts mostly show installed
  copies: a long-broken extension of mine still showed hundreds of active users.
- See **where people get stuck**: installed but never used, popup opened on the wrong page,
  download started but not finished.
- Know **which features** are used, to decide what to keep, fix or remove.
- Notice when an extension **breaks** (e.g. a site changes its API) before users report it.
- Add an extension without a database change.

Non-goals: marketing attribution, a dashboard (SQL is enough for now), public statistics.

## 2. Data rules

1. **Consent first.** Nothing is sent, and no install ID is created, before the user clicks
   **Allow**. Declining, closing the question unanswered, and turning usage data off later are
   never reported.
2. **No content from the sites an extension works on**: no URLs, titles, site IDs or text.
   For Udemy: no course or lecture names or IDs, nothing from the account.
3. **No free text.** Values come from fixed lists or ranges. No raw errors or stack traces.
4. **IP addresses and the `Origin` header are never stored or logged.** Trap: in Firefox the
   origin is `moz-extension://<uuid>`, random per installation, so it works as an install ID.
5. **Nothing from private browsing.** Mozilla's policy forbids storing it (§11).
6. **Every field answers a question** that could change what I build.
7. **Read data in aggregate.** Chrome's policy restricts humans reading user data that isn't
   aggregated and anonymized (§11). The install ID is for counting and linking in queries, not
   for browsing one person's history.

## 3. API

Base URL: `https://extension-analytics.navarchus.dev`. Installed extensions keep calling it,
so the host and the `/v1` format are permanent once a client is released. An incompatible
format gets `/v2`, and `/v1` keeps working.

### `POST /v1/events`

One event per request, `Content-Type: application/json`, body up to 4 KB:

```json
{
  "app": "udemy-transcript",
  "app_version": "0.3.0",
  "install_id": "7b0c2f0e-5a53-4a4e-9f0c-0d5f0f6c1a11",
  "installed_on": "2026-12-22",
  "install_type": "normal",
  "browser": "firefox",
  "browser_version": 146,
  "os": "linux",
  "ui_language": "en-US",
  "share_country": true,
  "event": "download_finished",
  "props": {
    "download_id": "f3c1a9d2-3c0b-4b57-8a43-5b1f2d8e7c90",
    "language": "de",
    "result": "no_transcripts"
  }
}
```

| Field | Rule |
| --- | --- |
| `app` | an app defined in the Worker (§5) |
| `app_version` | `^[0-9A-Za-z.+-]{1,20}$` |
| `install_id` | UUID v4 |
| `installed_on` | `YYYY-MM-DD`, optional |
| `install_type` | `normal`, `development`, `sideload`, `admin`, `other` |
| `browser` | `chrome`, `edge`, `brave`, `opera`, `vivaldi`, `firefox`, `other` |
| `browser_version` | major version, integer 1 to 9999, optional |
| `os` | `win`, `mac`, `linux`, `android`, `cros`, `other` |
| `ui_language` | language tag such as `en` or `pt-BR`, up to 20 characters, optional |
| `share_country` | boolean, default `false`. The Worker stores the country only when `true` |
| `event` | an event defined for that app, or a common event (§5) |
| `props` | object matching that event's schema, default `{}` |

- For `install_type`, `browser` and `os`, an unknown value becomes `other`.
- Unknown apps, unknown events and invalid values are rejected with `400`.
- **Unknown fields are dropped, not rejected**, both at the top level and in `props`. A field
  sent by mistake never reaches the database, and the rest of the event still counts.
- `props` values may arrive as strings (`"12"`, `"true"`), because WXT's analytics module only
  allows strings. Schemas convert them to the right type before saving. No prop is a number or
  boolean yet, so the first one that is must add the conversion and a test for it.
- The Worker adds `received_at` and `country` (`request.cf.country`). Client clocks aren't trusted.

Responses: `204` saved, `400` invalid, `413` too large, `429` rate-limited, `503` database
unavailable. Clients ignore all of them: no retries and no queue, a lost event is acceptable.

### `DELETE /v1/installs/<install_id>`

Deletes every event with that install ID, in every app. Returns `204` when done, including when
nothing matched, `400` if the ID isn't a UUID v4, `429` when rate-limited, and `503` if the delete
failed. **It must never report success on failure:** the client forgets its ID on `204`, after which
nobody can request the deletion again.

Knowing the random ID is the authorization. The API never returns stored data.

### Both routes

- CORS allows any origin (`*`): Firefox origins are random per install, so there is no list to
  allow, and nothing can be read back. JSON bodies and `DELETE` both trigger a preflight.
  Extensions therefore need no host permission for this domain.
- Rate-limited with Cloudflare's binding, keyed by IP: 60 requests a minute to start. Cloudflare counts
  per location, so the limit is approximate. The IP is used only for that call.

## 4. Database (D1)

One table for all apps. **A field that makes sense for every extension is a column; anything
else goes in `props`.**

```sql
CREATE TABLE events (
  id              INTEGER PRIMARY KEY,
  received_at     INTEGER NOT NULL,            -- unix ms, set by the Worker
  app             TEXT    NOT NULL,
  event           TEXT    NOT NULL,
  install_id      TEXT,                        -- NULL once unlinked (§6)
  app_version     TEXT    NOT NULL,
  installed_on    TEXT,                        -- NULL once unlinked (§6)
  install_type    TEXT    NOT NULL,
  browser         TEXT    NOT NULL,
  browser_version INTEGER,
  os              TEXT    NOT NULL,
  ui_language     TEXT,
  country         TEXT,                        -- two letters, NULL if not shared
  props           TEXT    NOT NULL DEFAULT '{}'
);
CREATE INDEX events_app_event_time ON events (app, event, received_at);
CREATE INDEX events_install_time   ON events (install_id, received_at);

CREATE TABLE monthly_totals (
  month  TEXT    NOT NULL,                     -- '2026-12'
  app    TEXT    NOT NULL,
  metric TEXT    NOT NULL,                     -- 'active_installs', ...
  value  INTEGER NOT NULL,
  PRIMARY KEY (month, app, metric)
);
```

Query `props` with SQLite's JSON operators, and hide them behind a view per app:

```sql
SELECT props ->> '$.result' AS result, COUNT(*) AS downloads
FROM events
WHERE app = 'udemy-transcript' AND event = 'download_finished'
GROUP BY result;
```

A `props` field that is queried often can become an indexed generated column later, without
touching any client. Keep useful queries as `.sql` files in `queries/`.

Free-plan budget: 100,000 rows written a day, and each index adds a written row, so roughly
33,000 events a day. Worker requests are also capped at 100,000 a day **across the whole
Cloudflare account**, so a flood here could affect my other free Workers.

A free database also stops at 500 MB, very roughly a million events. Keeping events permanently (§6)
will eventually need the paid plan or a cleanup rule.

## 5. Events

Each app has one file in the Worker, `src/apps/<app>.ts`, listing its events and their `props`
as Zod schemas.

**Changing them.** Old extension versions keep sending old data, so:

- Deploy the Worker before releasing the extension version that needs it.
- Only add optional fields. Never rename one or change its meaning; add a new one instead.

### Common events (every app)

| Event | When | Props |
| --- | --- | --- |
| `consent_given` | each time the user allows usage data, including turning it back on | none |

It is the baseline: without it, someone who agrees but never opens the extension is invisible.
Count distinct installs, not events. It means "agreed at some point", not "currently on": an install
that goes quiet may have turned usage data off, uninstalled, or stopped using the extension, and the
data can't tell which. The event is named after what happened, not after the button, so the button can
be reworded without making the name wrong.

### `udemy-transcript`

| Event | When | Props |
| --- | --- | --- |
| `popup_opened` | the popup has worked out the current page | `page_state` |
| `languages_failed` | the course's caption languages could not be loaded for the popup's picker | `error_kind` |
| `download_started` | once per Start, when the curriculum has loaded or failed to load | `download_id`, `language`, `lectures` (optional) |
| `download_finished` | each time the download loop ends, except by pausing | `download_id`, `language`, `result`, `error_kind` (optional), `failed_share`, `no_transcript_share`, `duration` |
| `feature_used` | the button is clicked | `feature` |

| Prop | Values |
| --- | --- |
| `page_state` | `ready`, `not_course_player`, `needs_reload`, `course_id_missing`: the address is a course player's, but the page has no readable course ID |
| `download_id` | random UUID created on Start and kept through pause, resume and retry. Never derived from the course ID |
| `language` | caption language code, `^[a-z]{2,3}$` |
| `lectures` | `1-50`, `51-200`, `201+` |
| `result` | `ok`: every lecture has a transcript. `partial`: some do. `no_transcripts`: finished, but none do. `error`: stopped early |
| `error_kind` | `network`, `http_401_403`, `http_404`, `http_429`, `http_5xx`, `http_other`, `course_id_missing`, `curriculum_shape`, `captions_shape`, `storage`, `zip` (the ZIP file could not be built), `other`. In `download_finished`, the most common one if lectures failed for several reasons |
| `failed_share`, `no_transcript_share` | `0`, `1-49`, `50-99`, `100` (percent of lectures); optional when `result` is `error` |
| `duration` | `<1m`, `1-5m`, `5-15m`, `15m+`, for this run of the loop |
| `feature` | `pause`, `resume`, `retry_failed`, `save_zip`, `delete_course`, `help` |

- The extension itself marks a download `completed` even if every lecture failed or had no
  transcript, so `result` must be computed from the lectures, not copied from that status.
- Retrying ends the loop again, so one `download_id` can have several `download_finished` events.
  Use the latest one per download when measuring success.
- `course_id_missing` in `page_state` is how a change to Udemy's player page shows up: without a course ID
  there is no Start button, so no download can report it. A page that is still loading may send it too, so
  look for a rise, not for single events.
- `languages_failed` can repeat for one course: each time the popup opens after a failure, it tries again.
  Count installs, not events.

## 6. Retention

- **Events are kept permanently.**
- **They stay linked to an install for as long as it is active.** After 12 months without any
  event from that install, a daily job unlinks its events: `install_id` and `installed_on` become
  `NULL`, and `download_id` is removed from `props`.
- **Turning usage data off** only stops new events. The old ones are unlinked by the same rule.
- **"Delete my data"** deletes them from the database immediately (§3). D1's Time Travel can still restore
  an earlier state for 7 days on the free plan (30 on the paid one), and can't be turned off per row. The
  privacy page must say so. After restoring a backup, deletions made since then have to be repeated.

Why unlink: uninstalling erases the extension's copy of the ID, so that person can no longer ask
for deletion. `installed_on` goes too, because with country and system it can single someone out.

Unique installs can't be counted in unlinked events, so the job also saves each finished month's
totals to `monthly_totals`: `active_installs` for every app, plus `first_downloads` (installs
whose first download with a transcript was that month) for `udemy-transcript`.

The job must be safe to run twice and must work in batches, because updates count toward the
daily write limit. Totals are saved before unlinking and never recalculated, because unlinking and
deletions would lower them.

## 7. Pages

Static HTML and CSS in `public/`, served before the Worker code runs. No scripts, and no analytics
on the pages themselves.

- `/`: what this is, who runs it, which extensions use it, and the rules above in plain words.
- `/privacy/udemy-transcript`: every field collected and why, who can see it, retention, how to
  turn it off and delete data, how long backups keep deleted data (§6), contact, date of last change.
  It must include the statement that the use of data complies with the Chrome Web Store's Limited Use
  requirements (§11).

Both must be live before an extension that links to them is released.

## 8. Worker stack

- Strict TypeScript, Bun for packages and scripts, Biome and Lefthook.
- Cloudflare's `cf` CLI with `cloudflare.config.ts`, which Cloudflare recommends for new projects.
- Runtime dependencies: Hono (routes, CORS, body limit, errors) and Zod (validation). Nothing else.
- Plain SQL with `.sql` migrations. No ORM: there are only a few queries, and analysis is SQL anyway.
- Cron Trigger for the retention job, rate-limiting binding, static assets.
- Plain Vite, not the Vite+ toolchain `cf init` sets up: Vite+ brings its own linter and formatter,
  and Biome is what my other projects use.
- Vitest with `@cloudflare/vitest-plugin`, running the real queries against a local D1. It replaces
  the deprecated `@cloudflare/vitest-pool-workers`, and supports Vitest 5.
- **Invocation logs off** (`invocationLogs: false`). They are on by default and record request
  details, including the URL, which contains the install ID on `DELETE`. Never log request bodies.
- **Traces off, explicitly.** They are off by default today, but Cloudflare plans to turn them on
  together with logs, and they could record the same URL.

```
extension-analytics/
  design.md
  cloudflare.config.ts
  migrations/        SQL migrations
  public/            landing and privacy pages
  queries/           saved analysis SQL
  src/
    index.ts         routes and the scheduled job
    common.ts        schema of the general fields and common events
    apps/udemy-transcript.ts
    parse-event.ts   checks a request body against the schemas
    retention.ts     monthly totals and unlinking
  test/
```

## 9. Client (each extension)

- `@wxt-dev/analytics` provides `track()`, message passing to the background, and the on/off flag.
  A small custom provider builds the request in §3. It is the same file in every extension; only
  the app name differs.
- Traps in the WXT module (read in its source, 0.5.9):
  - It attaches the page URL and title to every event. The provider must not send them.
  - It creates **and stores** a user ID when the background starts, even while analytics is off.
    Override its `userId` storage so that no ID is saved before the user agrees.
  - `autoTrack()` sends element text and links. Don't use it.
- **Consent** is one question with two equal buttons, **Allow** and **No thanks**, on a page in its own tab.
  Not "Share", which can be read as sharing course content, and not "Send reports", which sounds like
  a one-time bug report and undersells what is sent.
  New users see it on the welcome page; after an update, the page opens once for users who haven't
  answered. Not in the popup: it is easy to miss.
- **Firefox 140+ (Android 142+)**: declare `required: ["none"]`,
  `optional: ["technicalAndInteraction", "locationInfo"]`. Allow calls `permissions.request()` for
  both, directly from the click. Users can change either later in `about:addons`, so check
  `permissions.getAll()` before each send: without `technicalAndInteraction` send nothing, without
  `locationInfo` send `share_country: false`.
- **Older Firefox** (no `data_collection` key in `permissions.getAll()`): analytics stays off.
- **Controls**: a "Send usage data" switch, and a separate "Delete my data" button that also
  works while it is off. Deleting turns usage data off, calls `DELETE`, and forgets the ID only on
  `204`. Allowing it again after deleting creates a new ID;
  turning it off and on without deleting keeps the same one.
- `install_type` comes from `management.getSelf()`, which needs no permission. `development` covers
  both GitHub users who load the unpacked ZIP and my own testing.
- Development builds send nothing. A failed or slow request must never affect the extension.

Consent text for udemy-transcript-downloader:

> **Allow usage data?**
>
> To help improve this extension, it can send the developer data about how you use it and any errors,
> with a random ID, your country, browser, system and language. It never sends course names or your
> Udemy account. You can turn this off or delete your data anytime.
>
> **[Allow]** **[No thanks]**

## 10. Building the Worker

1. Read the current docs for `cf`, Hono 5 and Cloudflare's Vitest plugin. Done on 2026-12-22, along
   with a trial project; §8 includes what it changed.
2. Scaffold the project, with invocation logs off from the start.
3. Migrations, then `POST /v1/events`, then `DELETE /v1/installs/<id>`, then the retention job, then
   the pages.
4. Tests must cover at least: each valid event; unknown app, event and value; unlisted fields never
   stored; country stored only with `share_country`; oversized body; preflight for both routes; delete removes only that install; a failed delete returns `503`;
   unlinking at 12 months and not before; running the job twice.
5. Run everything locally. **Ask the owner before** creating the D1 database, deploying, adding the
   domain, or creating a GitHub repository. The owner logs in to Cloudflare.
6. After deployment: send test events, check they are stored correctly, check that no IP, origin or
   install ID appears in the logs, then delete the test events.

## 11. Store policies

Read in full text on 2026-12-22. Not legal advice.

**[Chrome](https://developer.chrome.com/docs/webstore/program-policies/policies)**

- Needs prominent disclosure and affirmative consent inside the extension; the store listing or a
  privacy policy alone isn't enough. This rules out opt-out.
- Data must be necessary for the single purpose, "including related operational purposes, such as
  maintaining, securing, or measuring the performance and reliability". Reliability events fit
  clearly. Country and feature use are more open to a reviewer's judgment.
- Humans may not read user data unless the user explicitly consents to that specific data, or it is
  aggregated and anonymized for internal use. Hence rule 7 in §2, and "send the developer" in the
  consent text.
- Web browsing activity may not be collected for analytics. Keep `page_state` coarse: never which
  site or page the user was on.
- The privacy policy must cover persistent identifiers and server logs, and state Limited Use
  compliance. A policy URL becomes required for every submission after a four-week transition
  that Google plans to start in January 2027.

**[Mozilla](https://extensionworkshop.com/documentation/publish/add-on-policies/)**

- `technicalAndInteraction` covers usage and error data and can't be required. `locationInfo` lists
  "region" as an example, so country is treated as personal data and needs opt-in.
- Data from private browsing must not be stored.

## 12. Decisions

| Decision | Reason |
| --- | --- |
| Own Worker and D1, not PostHog or similar | Full control, permanent data, one place for all my extensions. PostHog's free plan keeps one year. Switching later means changing the provider or forwarding from the Worker. |
| One `events` table, details in `props` | A table per event or per app needs a migration for every addition. |
| Opt-in | Required by Chrome's policy, and easier to stand behind. |
| `workers.dev` not used | My own domain can move to another provider; a `workers.dev` address can't. |
| Literal name | People meet it in a consent prompt or a network log. It should explain itself. |

Changed from the 2026-11-24 draft:

| Then | Now | Why |
| --- | --- | --- |
| No install ID | Random install ID, created only after consent | Needed to count real users, see who returns, and tell one person's 50 errors from 50 people's. Cost: the data is no longer anonymous, so §6 and deletion exist. |
| No country | Country, added by the Worker | Helps decide which languages to support. Cost: `locationInfo` on Firefox. |
| Worker checks only the general fields | Worker checks every event and its props | Mistakes can't store private data, and `props` stays clean. Cost: a new event needs a Worker deploy first. |
| Shared client library, no WXT dependency | `@wxt-dev/analytics` and one copied provider file | Less to maintain. It supports WXT 0.20 and later, which covers my extensions. |
| Daily `active` event | Dropped | The install ID gives active users per day or month directly. |
| Chrome opt-in or opt-out undecided | Opt-in | See above. |

## 13. Open questions

- [ ] Which Firefox category a random install ID belongs to. `personallyIdentifyingInfo` lists "ID
      numbers" but describes real-world ones, and random IDs aren't mentioned. Ask Mozilla before
      submitting. Until then, describe the ID plainly in the consent text and the listing.
- [ ] Whether `installType` is `development` for a temporary add-on in Firefox.
- [ ] What the WXT module reports as `browser` in Brave, Opera and Vivaldi.
- [ ] How each browser exposes private windows to the popup and content script (rule 5 in §2).
- [ ] The rate limit: start generous, then adjust from real traffic.
