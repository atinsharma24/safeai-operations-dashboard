// Pure presentation helpers: no DOM, requests, or data cleaning.
const number = new Intl.NumberFormat('en-US');
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const compact = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 });
const esc = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const pct = value => value === null ? 'Unavailable' : `${(value * 100).toFixed(2)}%`;
const money = cents => cents === null ? 'Unavailable' : usd.format(cents / 100);
const date = value => new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`));
const range = (from, to) => `${date(from)}–${date(to)}, ${from.slice(0, 4)}`;

export function scopeLabel(data) {
  return `${range(data.filters.from, data.filters.to)} · ${data.filters.service || 'All services'}${data.filters.q ? ` · “${data.filters.q}”` : ''}`;
}

function attentionMarkup(data) {
  const { flags, eligible, windows } = data.attention;
  if (!flags.length) {
    const reason = data.days < 14 ? 'Select at least 14 days to compare two seven-day windows.'
      : eligible === 0 ? 'No services have seven days of valid traffic in both comparison windows.'
        : `${eligible} service${eligible === 1 ? '' : 's'} compared. None met the review thresholds; this does not establish service health.`;
    return `<section class="attention neutral" aria-labelledby="attention-title">
    <div class="attention-symbol" aria-hidden="true">ⓘ</div>
    <div><p class="eyebrow">REVIEW SIGNAL</p><h2 id="attention-title">${eligible ? 'No deterioration flags in this selection' : 'More coverage needed for a comparison'}</h2><p>${reason}</p>
    </div>
    </section>`;
  }
  return `<section class="attention" aria-labelledby="attention-title">
    <div class="attention-symbol" aria-hidden="true">!</div>
    <div class="attention-body"><p class="eyebrow">WORTH A CLOSER LOOK · ${flags.length} SERVICE${flags.length === 1 ? '' : 'S'}</p><h2 id="attention-title">${esc(flags[0].service)} error rate is rising</h2>${flags.map(flag => `<p><strong>${esc(flag.service)}: ${pct(flag.prior.errorRate)} → ${pct(flag.recent.errorRate)}</strong> <span class="delta">+${(flag.delta * 100).toFixed(2)} pp</span> · ${number.format(flag.recent.errors)} errors / ${number.format(flag.recent.requests)} requests in the latest window.</p>`).join('')}<p class="attention-context">${date(windows.recentFrom)}–${date(windows.recentTo)} vs ${date(windows.priorFrom)}–${date(windows.priorTo)}, 2026. Review heuristic, not an SLA alert. <a href="#signal-method">How this is flagged</a></p>
    </div>${data.filters.service === flags[0].service ? '' : `<button class="button attention-button" data-service="${esc(flags[0].service)}">Inspect ${esc(flags[0].service)}</button>`}</section>`;
}

export function chartMarkup(daily, width = 960) {
  const compact = width < 560;
  const height = compact ? 220 : 240, left = compact ? 58 : 80, right = compact ? 12 : 24, top = 24, bottom = 42;
  const values = daily.filter(day => day.errorRate !== null).map(day => day.errorRate * 100);
  const max = Math.max(0.4, ...values) * 1.15;
  const x = i => left + i * (width - left - right) / Math.max(1, daily.length - 1);
  const y = value => height - bottom - value / max * (height - top - bottom);
  const baseline = height - bottom;
  const segments = [];
  let segment = [];
  daily.forEach((day, i) => {
    if (day.errorRate === null) { if (segment.length) segments.push(segment); segment = []; }
    else segment.push([x(i), y(day.errorRate * 100)]);
  });
  if (segment.length) segments.push(segment);
  const path = points => points.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(2)},${py.toFixed(2)}`).join(' ');
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(fraction => {
    const value = max * fraction;
    return `<line class="grid-line" x1="${left}" x2="${width - right}" y1="${y(value)}" y2="${y(value)}"/><text class="axis-label" x="${left - 12}" y="${y(value) + 5}" text-anchor="end">${value.toFixed(2)}%</text>`;
  }).join('');
  // Keep both endpoints visible; reduce tick density, never the label font size.
  const tickCount = compact ? 3 : 5;
  const tickIndexes = [...new Set(Array.from({ length: tickCount }, (_, i) => Math.round(i * (daily.length - 1) / (tickCount - 1))))];
  return `<svg class="trend-chart" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="chart-title chart-description"><title id="chart-title">Daily weighted error rate</title><desc id="chart-description">${esc(range(daily[0].date, daily.at(-1).date))}. Errors divided by requests each day, for selected services. The vertical axis starts at zero. Missing observations are gaps. Exact daily values are in the expandable table below.</desc>${ticks}${segments.map(points => `<path class="chart-area" d="${path(points)} L${points.at(-1)[0]},${baseline} L${points[0][0]},${baseline} Z"/><path class="chart-line" d="${path(points)}"/>`).join('')}${daily.map((day, i) => day.errorRate === null ? '' : `<circle class="chart-point" cx="${x(i)}" cy="${y(day.errorRate * 100)}" r="3.5"><title>${date(day.date)}: ${pct(day.errorRate)}; ${number.format(day.errors)} errors / ${number.format(day.requests)} requests</title></circle>`).join('')}${tickIndexes.map(i => `<text class="axis-label" x="${x(i)}" y="${height - 12}" text-anchor="${i === 0 ? 'start' : i === daily.length - 1 ? 'end' : 'middle'}">${date(daily[i].date)}</text>`).join('')}</svg>`;
}

function qualityMarkup(data) {
  const { quality, summary } = data;
  return `<section class="quality-panel" id="data-quality" aria-labelledby="quality-title">
    <div class="section-heading">
    <div><p class="eyebrow">TRUST & COVERAGE</p><h2 id="quality-title">A few rough edges, made visible.</h2>
    </div><span class="tag">${quality.rawRows} source rows</span>
    </div>
    <div class="quality-grid">
    <div><strong>${quality.retainedRows} observations retained</strong><p>${quality.duplicates} exact duplicate removed. ${quality.quarantined} ambiguous row quarantined; no inferred service mapping.</p>
    </div>
    <div><strong>Cost is a partial subtotal</strong><p>One −$130.28 cost has unconfirmed meaning. Excluded from nonnegative cost only; its requests and errors are retained.</p>
    </div>
    <div><strong>No filled-in measurements</strong><p>Two null p95 values remain unavailable. ${quality.outOfOrder} date-order reversal sorted. No missing service-day is filled with zero.</p>
    </div></div><p class="coverage-note">This selection: ${summary.rows} observations · ${summary.countRows} valid request/error pairs · ${summary.costRows} usable costs · ${summary.latencyRows} reported daily p95 values. Global data notes above cover the entire source.</p>
    <details><summary>Inspect the source-row audit</summary>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Source row audit">
    <table class="audit-table">
    <caption>One-based row numbers refer to objects in the original JSON array.</caption>
    <thead>
    <tr><th scope="col">Row</th><th scope="col">Date / service</th><th scope="col">Handling</th>
    </tr>
    </thead>
    <tbody>${quality.issues.map(issue => `<tr><td>${issue.row}</td><td>${esc(issue.date)}<br><span class="muted">${esc(issue.service)}</span></td><td>${esc(issue.message)}</td>
    </tr>`).join('')}</tbody>
    </table>
    </div>
    </details>
    <details id="signal-method"><summary>Metric definitions & review thresholds</summary>
    <div class="method-notes"><p><strong>Error rate:</strong> total errors ÷ total requests, weighted by request volume. A zero denominator is unavailable. Counts refer to recorded requests across services, not unique users or journeys.</p><p><strong>Recorded cost:</strong> sum of available nonnegative USD values, using integer cents. It is not a complete bill or net spend; negatives may represent credits.</p><p><strong>Daily p95:</strong> the most recent observation in the selection, with its date. Daily percentiles are never averaged or pooled. Coverage shows days with observations, not proof of complete telemetry.</p><p><strong>Review signal:</strong> latest seven calendar days vs preceding seven within the selected range. Both need all seven days of valid request/error pairs. Flag when error rate rises by at least 0.30 percentage points and reaches at least 1.5× its prior rate, with at least 100 recent errors. No statistical significance or SLA is implied. ${data.attention.eligible} service(s) eligible in this selection.</p>
    </div>
    </details>
    </section>`;
}

export function dashboardMarkup(data) {
  const s = data.summary;
  const costPartial = s.costRows < s.rows;
  const selected = data.filters.service || 'All services';
  return `${attentionMarkup(data)}
    <section class="kpis" aria-label="Selected period key metrics">
      <article class="kpi"><p class="kpi-label">Weighted error rate <span class="metric-icon" aria-hidden="true">%</span></p><p class="kpi-value">${pct(s.errorRate)}</p><p>${number.format(s.errors)} errors / ${number.format(s.requests)} requests</p><span class="kpi-caption">Across the selected period</span>
    </article>
      <article class="kpi"><p class="kpi-label">Total requests <span class="metric-icon" aria-hidden="true">≋</span></p><p class="kpi-value" title="${number.format(s.requests)} requests">${compact.format(s.requests)}</p><p>${number.format(s.requests)} recorded requests</p><span class="kpi-caption">${data.services.length} services · ${s.observedDays} observed days / ${data.days} selected</span>
    </article>
      <article class="kpi"><p class="kpi-label">Recorded cost <span class="tag ${costPartial ? 'warning-tag' : ''}">${costPartial ? 'Partial' : 'USD'}</span></p><p class="kpi-value">${money(s.costCents)}</p><p>${s.costRows} usable costs / ${s.rows} observations</p><span class="kpi-caption">Nonnegative values only · <a href="#data-quality">Data policy</a></span>
    </article>
    </section>
    ${s.rows === 0 ? `<section class="empty-state"><h2>No observations match these filters</h2><p>Try a different service or region, or reset to the full dataset.</p><button class="button primary" data-reset>Reset filters</button>
    </section>` : `<section class="panel trend-panel" aria-labelledby="trend-heading">
    <div class="section-heading">
    <div><h2 id="trend-heading">Reliability over time</h2><p>Daily error rate · weighted by request volume</p>
    </div><span class="legend"><span aria-hidden="true"></span>${esc(selected)}</span>
    </div>
    <div class="chart-scroll" tabindex="0" role="region" aria-label="Daily error rate chart">${chartMarkup(data.daily)}</div>
    <details class="daily-details"><summary>View daily values <span class="muted">· accessible data table</span></summary>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Daily usage values">
    <table>
    <caption>Daily totals for the applied filters. Unavailable means no valid denominator or cost observation.</caption>
    <thead>
    <tr><th scope="col">Date</th><th scope="col">Requests</th><th scope="col">Errors</th><th scope="col">Error rate</th><th scope="col">Recorded cost (USD)</th>
    </tr>
    </thead>
    <tbody>${data.daily.map(day => `<tr><th scope="row">${date(day.date)}</th><td>${day.countRows ? number.format(day.requests) : 'Unavailable'}</td><td>${day.countRows ? number.format(day.errors) : 'Unavailable'}</td><td>${pct(day.errorRate)}</td><td>${money(day.costCents)}${day.costRows < day.rows ? ' (partial)' : ''}</td>
    </tr>`).join('')}</tbody>
    </table>
    </div>
    </details>
    </section>
    <section class="panel services-panel" aria-labelledby="services-heading">
    <div class="section-heading">
    <div><h2 id="services-heading">Service breakdown <span class="count-badge">${data.services.length}</span></h2><p>Sorted by total errors · select a service to focus the view</p>
    </div><span class="muted table-hint">Daily p95 is not a period percentile</span>
    </div>
    <p class="scroll-hint" id="service-scroll-hint" hidden>Scroll horizontally for all columns · swipe, or focus the table and use ← →.</p>
    <div class="table-scroll" tabindex="0" role="region" aria-label="Service usage breakdown" aria-describedby="service-scroll-hint">
    <table class="services-table">
    <caption class="visually-hidden">Usage by service for ${esc(range(data.filters.from, data.filters.to))}. Latest daily p95 includes the observation date.</caption>
    <thead>
    <tr><th scope="col">Service / region</th><th scope="col">Requests</th><th scope="col">Errors / rate</th><th scope="col">Recorded cost</th><th scope="col">Latest daily p95</th><th scope="col">Observed days</th>
    </tr>
    </thead>
    <tbody>${data.services.map(service => `<tr><th scope="row"><button class="service-button" data-service="${esc(service.service)}">${esc(service.service)}</button>${data.attention.flags.some(flag => flag.service === service.service) ? '<span class="service-flag">Review</span>' : ''}<span class="region">${esc(service.regions.join(', '))}</span></th><td>${number.format(service.requests)}</td><td><strong>${pct(service.errorRate)}</strong><span class="cell-note">${number.format(service.errors)} errors</span></td><td>${money(service.costCents)}${service.costRows < service.rows ? '<span class="cell-note cost-note">Partial coverage</span>' : ''}</td><td>${service.latestP95 === null ? 'Unavailable' : `${number.format(service.latestP95)} <span class="muted">ms</span>`}<span class="cell-note">${date(service.latestDate)}</span></td><td>${service.observedDays} <span class="muted">/ ${data.days}</span></td>
    </tr>`).join('')}</tbody>
    </table>
    </div><p class="table-footnote">${s.rows} retained observations in this selection. Unobserved days are not assumed to have zero traffic.</p>
    </section>`}
    ${qualityMarkup(data)}`;
}
