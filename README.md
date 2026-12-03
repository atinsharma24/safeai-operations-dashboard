# SafeAI operations dashboard

A morning review of **October 1–30, 2026** usage: weighted error rate, request volume, recorded cost, a daily trend, and a service breakdown. A review signal points to deterioration with the actual comparison windows and denominators. This is a historical snapshot, not live monitoring.

Built with Codex for the SafeAI take-home assignment.

## Run

Prerequisites: **Node.js 22 or newer**, with npm. No package installation, external services, environment file, or build step is needed.

```sh
npm start
```

Open **http://127.0.0.1:3000**. Stop with Ctrl+C. If that port is occupied:

```sh
PORT=3001 npm start
```

The server binds only to loopback. It reads the dataset once at startup; restart after changing the source. Invalid data files, invalid ports, and bind failures print an error and exit unsuccessfully.

Apply a service, inclusive date range, and/or case-insensitive service/region search. Filters intersect and apply with the **Apply filters** button or Enter. Clicking a service or **Inspect search** preserves applied dates and clears search. **Reset** restores the full dataset. Applied filters are kept in the URL for reload/copying. The trend fits its container with fewer date ticks on mobile; tables scroll within their own regions. The service table shows scrolling instructions when its columns overflow.

## Check

```sh
npm run check
npm test
```

Tests use Node's built-in test runner. They cover the original anomalies and data checksum, conflicting observations, invalid denominators, weighted aggregation, cents, filtering, empty results, percentile handling, review thresholds, API routes/assets/errors, HTML escaping, chart gaps, and controller recovery. Small synthetic fixtures test edge cases; the dashboard and reconciliation tests use the actual assignment file.

Latest verification (December 3, 2026): **45/45 Node tests and 17/17 Chrome browser checks passed**, including real HTTP, mobile layouts at 320 and 390 px, keyboard navigation, filters and error recovery. See [REVIEW.md](REVIEW.md) for optional browser QA commands and limitations.

## How it works

| File | Responsibility |
| --- | --- |
| `data/service-usage.json` | Original, unchanged assignment file |
| `src/data.js` | Validate, deduplicate, quarantine, filter, aggregate, and derive review signals; no I/O |
| `src/server.js` | Load once; serve JSON and an explicit static-file allowlist using `node:http` |
| `public/app.js` | Form state, API requests, cancellation, loading/error recovery, and applied URL state |
| `public/view.js` | Pure HTML/SVG rendering and display formatting; no data cleaning |
| `public/styles.css` | Responsive layout, contrast, focus states, contained horizontal scrolling |
| `test/` | Data, API, controller, and rendering tests |

The browser asks the API for derived data; it does not independently recalculate metrics. All traffic, costs, and flags use the same retained observations. There are **zero third-party dependencies**. Built-in HTTP, test, file, and date APIs are enough for 241 source rows. A database, framework, build tool, and chart library would add setup and concepts without helping this task.

The initial plan was challenged before implementation: a dashboard needs trustworthy denominators more than more widgets. Averaging p95s would produce a misleading period percentile. Silently merging `Payments-API` would assume its identity. The implementation instead dates individual p95 observations and quarantines the ambiguous row.

### API

```text
GET /api/dashboard
GET /api/dashboard?service=search&from=2026-10-24&to=2026-10-30&q=southeast
```

Optional parameters: `service` (one of the eight names), `from`/`to` (`YYYY-MM-DD`, inclusive, within source bounds), and `q` (up to 100 characters; service or region substring). Omitted/empty dates use dataset bounds. Unknown, repeated, malformed, reversed, or out-of-bounds filters return **400** with an error and dataset metadata. A valid selection with no matches returns **200**, no service rows, and an unavailable error rate. Other paths return **404**; methods other than GET/HEAD return **405**. Internal request errors return a generic **500**.

Response fields: `meta`, `quality` (global source audit with one-based object row numbers), `filters`, `days`, `summary`, `services`, `daily`, and `attention`. Rates are fractions (`0.01` = 1%); `costCents` is integer USD cents; missing metrics are `null`. A daily entry with `rows: 0` represents an unobserved day: additive empty-set totals are zero internally, but the UI displays traffic as unavailable and draws no rate point. It is not a recorded zero-traffic day. No authentication or rate limiting is included for this local-only assignment server.

## Metrics and assumptions

- **Weighted error rate:** `sum(errors) / sum(requests)`, using valid pairs only. It is never an average of service/day percentages. A zero denominator is unavailable. Requests are recorded service calls, not unique users, business transactions, or end-to-end journeys; services may handle the same journey.
- **Total requests:** sum of retained valid request counts for the applied selection. Observed-day coverage is shown; absence is not evidence of zero traffic.
- **Recorded cost:** sum of available nonnegative `cost_usd` observations as integer cents. The source uses two-decimal USD values. This is explicitly a partial nonnegative subtotal, not net spend or a complete bill. No negative is flipped or filled with zero.
- **Latest daily p95:** the most recent observation in the selection, shown with its date and milliseconds from `p95_ms`. If that latest value is missing, it stays unavailable. Percentiles are not averaged, summed, request-weighted, or presented as a period p95. Multiple regions on the latest date would also have no single p95; request-level samples/histograms would be needed to combine them.
- **Review signal:** for each service, compare the last seven selected calendar days with the preceding seven. Require seven observed days with valid count pairs in each window, a positive aggregate request denominator, at least 100 recent errors, a rate increase of at least **0.30 percentage points**, and a recent rate at least **1.5×** the prior rate. This is a transparent review heuristic, not a statistical significance test, incident diagnosis, or SLA. Fewer than 14 selected days or insufficient coverage produces an explanatory message. No prior data outside the selection is used.
- Dates are treated as calendar labels; UTC date arithmetic avoids local timezone shifts. The source does not define day-boundary timezone, error taxonomy, costs versus credits, or an SLA. No additional meaning is inferred.

In the full selection, `search` is flagged: **13,495 / 1,605,568 = 0.84%** on October 17–23, versus **42,156 / 1,564,182 = 2.70%** on October 24–30 (**+1.85 pp**). Seven services have sufficient comparison coverage; `web-gateway` does not because October 19 is unobserved under the policy below.

## Source audit and policy

Source: [official SafeAI dataset](https://hiring.safeai.global/datasets/service-usage.json), included unchanged as `data/service-usage.json`. The byte-level preservation test verifies SHA-256:

```text
b819e48538d09905f4a7a8b7c9cafab2da390ae0dc642480c698ec87220412c3
```

Schema: array of records containing `date`, `service`, `region`, `requests`, `errors`, `p95_ms`, and `cost_usd`. Inspected all **241 records**: 30 distinct dates, eight consistently named services plus one case variant. Dates and request/error counts are valid; there are no zero request denominators, errors exceeding requests, or conflicting exact date/service/region keys in this file.

| Observation | Count / location | Decision and impact |
| --- | --- | --- |
| Exact duplicate | 1 excess row: object 91 duplicates 90; `payments-api`, Oct 12 | Keep one. Prevents double counting 92,895 requests, 280 errors, and $92.04. |
| Ambiguous service label | Object 152: `Payments-API`, Oct 19 | Quarantine the whole row: 588,035 requests, 737 errors, $147.03, and 46 ms p95 are excluded. `payments-api` already has a separate row that day. Its metrics resemble another service, but that is not evidence sufficient to reassign it. |
| Negative cost | Object 67: `search`, Oct 9, −$130.28 | Meaning is unconfirmed and could be a credit. Exclude from the nonnegative cost subtotal only; retain its 273,809 requests, 1,695 errors, and 248 ms p95. Do not call the subtotal net spend. |
| Null p95 | 2: `media-resize` Oct 5; `auth-api` Oct 15 | Keep other measurements; no latency imputation. |
| Date-order reversal | 1 adjacent reversal: object 204 is Oct 25 after Oct 26 | Sort retained records by date/service/region. No values changed. |
| Uneven named-service coverage | `web-gateway`: 29 observed days, no Oct 19; other seven names: 30 each after deduplication | Report coverage. Do not invent a missing zero row or assert the quarantined row belongs here. |

Result: **239 retained observations**, **239 valid count pairs**, **238 usable costs**, **237 daily p95 values**. Full totals: **44,229,319 requests**, **167,518 errors**, **0.3787488% weighted error rate**, **$16,713.25 recorded nonnegative cost**. For reconciliation only, the retained signed cost sum would be **$16,582.97** if the negative were accepted; this is not the displayed metric.

Validation is strict: numeric strings are not coerced; invalid request/error pairs are excluded together; invalid latency/cost is excluded only from its own metric; unrecognized services or invalid date/region rows are quarantined. Exact duplicates ignore property ordering. If distinct records conflict on date/service/region, all conflicting records are quarantined rather than selecting a winner or treating them as independent buckets. The eight allowed names are deliberately specific to this snapshot.

## Limits and one next improvement

The first concrete improvement would be to **confirm a source data contract with the provider**, especially the identity of object 152 and whether negative costs are credits. Add explicit correction rules and regression fixtures only once confirmed. That would improve completeness without hiding guesses.

Other limits: the app is a fixed, small historical dataset; header context and the short quality narrative are snapshot-specific. There is no live ingestion, persistence, user identity, region selector, or latency distribution. Error trends across all services can reflect traffic mix; use the service filter before attributing a cause. Chrome desktop and mobile viewport checks passed; Safari, Firefox and full assistive-technology testing are outside the verified scope.

## Codex usage

Codex inspected the data, challenged the initial plan, implemented the dashboard and tests, and addressed four issues identified in a separate Chrome QA run. The final implementation was independently checked over real HTTP and in Chrome. The source data and calculation policy were preserved during UI remediation.
