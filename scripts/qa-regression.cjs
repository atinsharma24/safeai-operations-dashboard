// Run against the existing server: node scripts/qa-regression.cjs
// Optional browser QA; Playwright is not a runtime dependency.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const base = 'http://127.0.0.1:3000';
const output = path.resolve(__dirname, '../.test-artifacts/qa');
fs.mkdirSync(output, { recursive: true });

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const results = [];
    const settle = async () => {
      await page.locator('#dashboard[aria-busy=false]').waitFor();
      await page.waitForFunction(() => {
        const chart = document.querySelector('.trend-chart');
        return chart && Math.abs(chart.viewBox.baseVal.width - chart.getBoundingClientRect().width) < 0.1;
      });
    };
    const check = async (name, run) => {
      try {
        const detail = await run();
        results.push({ name, pass: true, detail });
        console.log('PASS', name, detail ?? '');
      } catch (error) {
        results.push({ name, pass: false, detail: error.message });
        console.error('FAIL', name, error.message);
      }
    };
    await page.goto(base);
    await settle();
    // This reload checks that the running server serves the edited static assets.
    await page.reload();
    await settle();

    await check('Full mobile trend at 390 and 320px, readable ticks, exact values and missing gaps', async () => {
      const measurements = [];
      for (const width of [390, 320]) {
        await page.setViewportSize({ width, height: 844 });
        await settle();
        const m = await page.locator('.trend-chart').evaluate(svg => {
          const box = svg.getBoundingClientRect();
          const points = [...svg.querySelectorAll('.chart-point')];
          const dates = [...svg.querySelectorAll('.axis-label')].filter(el => el.textContent.startsWith('Oct'));
          return {
            dates: dates.map(el => el.textContent),
            visiblePoints: points.every(el => { const r = el.getBoundingClientRect(); return r.left >= box.left && r.right <= box.right; }),
            pointCount: points.length,
            minFont: Math.min(...[...svg.querySelectorAll('.axis-label')].map(el => parseFloat(getComputedStyle(el).fontSize) * el.getScreenCTM().a)),
            nonoverlappingDates: dates.every((el, i) => !i || dates[i - 1].getBoundingClientRect().right <= el.getBoundingClientRect().left),
            scroll: svg.parentElement.scrollWidth, box: svg.parentElement.clientWidth,
          };
        });
        assert.deepEqual(m.dates, ['Oct 1', 'Oct 16', 'Oct 30']);
        assert.equal(m.pointCount, 30);
        assert(m.visiblePoints && m.nonoverlappingDates, JSON.stringify(m));
        assert(m.minFont >= 13, JSON.stringify(m));
        assert(m.scroll <= m.box, JSON.stringify(m));
        measurements.push({ width, ...m });
        await page.screenshot({ path: path.join(output, `remediated-${width}.png`), fullPage: true });
      }
      await page.goto(`${base}/?service=search`);
      await settle();
      assert.match(await page.locator('.chart-point').last().textContent(), /Oct 30: 3\.59%; 9,911 errors \/ 276,439 requests/);
      await page.locator('.daily-details summary').click();
      assert.match(await page.locator('.daily-details tbody tr').last().innerText(), /276,439\s+9,911\s+3\.59%/);
      await page.goto(`${base}/?service=web-gateway&from=2026-10-18&to=2026-10-20`);
      await settle();
      assert.equal(await page.locator('.chart-line').count(), 2);
      assert.equal(await page.locator('.chart-point').count(), 2);
      await page.locator('.daily-details summary').click();
      assert.match(await page.locator('.daily-details tbody tr').nth(1).innerText(), /Oct 19\s+Unavailable/);
      return measurements;
    });

    await check('Service table has visible accessible hint and keyboard scrolling only when needed', async () => {
      await page.goto(base);
      await settle();
      for (const width of [320, 390, 1440]) {
        await page.setViewportSize({ width, height: 844 });
        const region = page.getByRole('region', { name: 'Service usage breakdown', exact: true });
        const overflow = await region.evaluate(el => el.scrollWidth > el.clientWidth);
        await page.waitForFunction(expected => document.querySelector('#service-scroll-hint').hidden === !expected, overflow);
        assert.equal(await page.locator('#service-scroll-hint').isVisible(), overflow);
        assert.equal(await region.getAttribute('aria-describedby'), 'service-scroll-hint');
        assert.equal(await page.locator('.services-table thead th').count(), 6);
        if (overflow) {
          await region.evaluate(el => { el.scrollLeft = 0; });
          await region.focus();
          await page.keyboard.press('ArrowRight');
          await page.waitForFunction(() => document.querySelector('.services-panel .table-scroll').scrollLeft > 0);
        }
      }
    });

    await check('320px has zero page overflow and every filter control stays inside its card', async () => {
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await settle();
        const m = await page.evaluate(() => {
          const card = document.querySelector('#filters').getBoundingClientRect();
          return {
            page: document.documentElement.scrollWidth, viewport: document.documentElement.clientWidth,
            controls: [...document.querySelectorAll('#filters input, #filters select, #filters button')].map(el => {
              const r = el.getBoundingClientRect();
              return { id: el.id || el.textContent, inside: r.left >= card.left && r.right <= card.right && r.top >= card.top && r.bottom <= card.bottom };
            }),
          };
        });
        assert(m.page <= m.viewport, JSON.stringify(m)); // Deliberately no 1px tolerance.
        assert(m.controls.every(control => control.inside), JSON.stringify(m));
      }
    });

    await check('Flag explanation opens, receives focus and scrolls for click/Enter after rerender', async () => {
      await page.goto(base);
      await settle();
      for (const keyboard of [false, true]) {
        const link = page.getByRole('link', { name: 'How this is flagged' });
        const query = new URL(page.url()).search;
        if (keyboard) { await link.focus(); await page.keyboard.press('Enter'); }
        else await link.click();
        const details = page.locator('#signal-method');
        assert(await details.evaluate(el => el.open));
        assert(await details.locator('summary').evaluate(el => el === document.activeElement));
        assert(await details.locator('.method-notes').isVisible());
        const box = await details.locator('summary').boundingBox();
        assert(box.y >= 0 && box.y < 844, JSON.stringify(box));
        assert.equal(new URL(page.url()).hash, '#signal-method');
        assert.equal(new URL(page.url()).search, query);
        // Replace the entire dashboard before the next activation.
        if (!keyboard) {
          await page.getByRole('button', { name: 'Inspect search' }).click();
          await settle();
        }
      }
    });
    fs.writeFileSync(path.join(output, 'regression-results.json'), JSON.stringify({ browser: browser.version(), results }, null, 2));
    console.log(`TOTAL ${results.filter(result => result.pass).length}/${results.length}`);
    process.exitCode = results.some(result => !result.pass) ? 1 : 0;
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
