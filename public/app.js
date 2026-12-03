import { chartMarkup, dashboardMarkup, scopeLabel } from './view.js';

const $ = selector => document.querySelector(selector);
const dashboard = $('#dashboard');
const form = $('#filters');
let activeRequest;
let metadata;
let currentData;
// Observe the rendered regions again after every filter response replaces them.
const layoutObserver = new ResizeObserver(entries => {
  for (const { target, contentRect } of entries) {
    if (target.matches('.chart-scroll') && contentRect.width > 0) {
      target.innerHTML = chartMarkup(currentData.daily, contentRect.width);
    } else if (target.matches('.services-panel .table-scroll')) {
      $('#service-scroll-hint').hidden = target.scrollWidth <= target.clientWidth;
    }
  }
});

function setMeta(meta) {
  if (metadata) return;
  metadata = meta;
  const all = document.createElement('option');
  all.value = '';
  all.textContent = 'All services';
  $('#service').replaceChildren(all);
  for (const service of meta.services) {
    const option = document.createElement('option');
    option.value = service;
    option.textContent = service;
    $('#service').append(option);
  }
  for (const id of ['from', 'to']) {
    $(`#${id}`).min = meta.from;
    $(`#${id}`).max = meta.to;
  }
}
function setForm(filters) {
  for (const key of ['service', 'from', 'to', 'q']) $(`#${key}`).value = filters[key];
}

async function load(params, updateUrl = true) {
  activeRequest?.abort();
  const controller = new AbortController();
  activeRequest = controller;
  dashboard.setAttribute('aria-busy', 'true');
  $('#status').textContent = 'Loading…';
  $('#error').hidden = true;
  try {
    const response = await fetch(`/api/dashboard${params.size ? `?${params}` : ''}`, { signal: controller.signal });
    const data = await response.json();
    if (data.meta) setMeta(data.meta);
    if (!response.ok) throw new Error(data.error || 'Could not load usage data.');
    if (controller.signal.aborted) return;
    currentData = data;
    setForm(data.filters);
    dashboard.innerHTML = dashboardMarkup(data);
    layoutObserver.disconnect();
    for (const selector of ['.chart-scroll', '.services-panel .table-scroll']) {
      const region = $(selector);
      if (region) layoutObserver.observe(region);
    }
    $('#scope').textContent = scopeLabel(data);
    dashboard.hidden = false;
    $('#status').textContent = `${data.summary.rows} observations shown`;
    if (updateUrl) {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(data.filters)) if (value) query.set(key, value);
      history.replaceState(null, '', `${location.pathname}?${query}${location.hash}`);
    }
  } catch (error) {
    if (error.name === 'AbortError') return;
    dashboard.hidden = true;
    $('#status').textContent = 'Unable to load results';
    $('#scope').textContent = 'Results unavailable';
    $('#error').hidden = false;
    $('#error').replaceChildren();
    const message = document.createElement('p');
    message.textContent = error.message;
    const retry = document.createElement('button');
    retry.className = 'button primary';
    retry.textContent = 'Retry';
    retry.addEventListener('click', () => load(params));
    const reset = document.createElement('button');
    reset.className = 'button reset';
    reset.textContent = 'Reset filters';
    reset.addEventListener('click', () => load(new URLSearchParams()));
    $('#error').append(message, retry, reset);
  } finally {
    if (activeRequest === controller) dashboard.setAttribute('aria-busy', 'false');
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  load(new URLSearchParams(new FormData(form)));
});
form.addEventListener('input', () => { $('#status').textContent = 'Filters changed · apply to update'; });
$('#reset').addEventListener('click', () => load(new URLSearchParams()));
dashboard.addEventListener('click', event => {
  if (event.target.closest('a[href="#signal-method"]')) {
    event.preventDefault();
    const details = $('#signal-method');
    details.open = true;
    details.querySelector('summary').focus({ preventScroll: true });
    details.scrollIntoView({ block: 'start' });
    history.replaceState(null, '', `${location.pathname}${location.search}#signal-method`);
    return;
  }
  const reset = event.target.closest('[data-reset]');
  if (reset) return void load(new URLSearchParams());
  const button = event.target.closest('[data-service]');
  if (button && currentData) load(new URLSearchParams({ ...currentData.filters, service: button.dataset.service, q: '' }));
});
window.addEventListener('popstate', () => load(new URLSearchParams(location.search), false));
load(new URLSearchParams(location.search));
