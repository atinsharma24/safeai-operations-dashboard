# Verification and limitations

Verified on December 3, 2026 with Node 26.13.0 and Chrome 158.0.8127.89 against the local HTTP server.

| Check | Result |
| --- | --- |
| Syntax (`npm run check`) | Pass |
| Node test suite (`npm test`) | 45 passed, 0 failed, 0 skipped |
| Browser functional checks | 13 passed |
| Targeted browser regression checks | 4 passed |
| Clean page load | No console errors, failed requests or external requests |
| Dataset SHA-256 | Original bytes preserved |

Browser tests cover actual API results, totals, filters, empty states, missing data, URL persistence, invalid input recovery, simulated network failure and retry, keyboard navigation, and desktop/mobile layouts. The targeted regression suite verifies all 30 chart points on mobile, accessible table scrolling hints, zero page overflow at 320px, and expanding/focusing the review explanation. Browser checks were executed outside the restricted Codex sandbox, which could not launch Chrome or bind a local server.

## Reproduce

Start the application with `npm start`. Run `npm run check` and `npm test` in another terminal. For optional browser QA, install Playwright separately and have Google Chrome installed. With Playwright resolvable by Node, run:

```sh
node scripts/qa-browser.cjs
node scripts/qa-regression.cjs
```

Alternatively, set `PLAYWRIGHT_MODULE` to the path of an existing Playwright installation. Both scripts use localhost:3000 and write screenshots/results to ignored `.test-artifacts/qa/`. No browser tooling is required to run the application or Node tests.

## Limits

Chrome was tested at 1440, 390 and 320 CSS pixels. Safari, Firefox, real mobile devices and full screen-reader testing have not been verified. The app uses a fixed historical dataset; its cleaning rules are deliberately conservative. See README for the data audit, metric definitions, and proposed next improvement.
