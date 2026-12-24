import { observeBorrowedStream } from '../dist/index.js';

const byId = id => document.getElementById(id);
const canvas = byId('source'), context = canvas.getContext('2d');
let phase = 0, active = null;
function paint() {
  const scene = byId('scene').value;
  context.fillStyle = scene === 'dark' ? '#101010' : scene === 'clipped' ? '#ffffff' : '#808080';
  context.fillRect(0, 0, canvas.width, canvas.height);
  if (scene === 'pattern' || scene === 'dark') {
    const offset = phase++ % 48;
    context.fillStyle = scene === 'dark' ? '#181818' : '#b8c1b8';
    for (let x = -48; x < 350; x += 48) context.fillRect(x + offset, 0, 22, 240);
    context.fillStyle = scene === 'dark' ? '#080808' : '#344d3d';
    for (let y = 20; y < 240; y += 50) context.fillRect(0, y, 320, 14);
  }
}
paint(); byId('scene').addEventListener('change', paint);
function status(value, title, summary) {
  byId('overall').textContent = value; byId('overall').dataset.status = value;
  byId('report-title').textContent = title; byId('summary').textContent = summary;
}
function number(value, unit = '') { return value === null || value === undefined ? 'Unknown' : Number(value.toFixed(3)) + (unit ? ' ' + unit : ''); }
const labels = {
  meanLuma: 'Mean luma', lumaStdDev: 'Luma spread', darkFraction: 'Dark fraction',
  clippedFraction: 'Clipped fraction', relativeDetail: 'Relative detail',
  frameWidth: 'Observed frame width', frameHeight: 'Observed frame height',
  presentationCadenceHz: 'Presentation cadence', intervalStdDevMs: 'Interval variation'
};
function render(report) {
  const descriptions = {
    OK: 'All configured required rules passed. This says nothing about unconfigured metrics or physical-camera readiness.',
    WARN: 'At least one required metric is inside a warning band. Review the individual rules.',
    FAIL: 'At least one known required metric failed its explicit bounds. Unknown values may still exist.',
    UNKNOWN: 'The configured required rules cannot establish a result, or no required profile is active.'
  };
  status(report.readiness, report.readiness === 'UNKNOWN' ? 'An honest unknown' : 'Required rules evaluated', descriptions[report.readiness]);
  byId('samples').textContent = String(report.sampleCount);
  byId('cadence').textContent = number(report.timing.presentationCadenceHz, 'Hz');
  byId('jitter').textContent = number(report.timing.intervalStdDevMs, 'ms');
  byId('completion').textContent = report.completion;
  const rows = byId('metric-rows'); rows.replaceChildren();
  if (!report.evaluation.metrics.length) {
    const row = rows.insertRow(), cell = row.insertCell(); cell.colSpan = 4; cell.className = 'empty';
    cell.textContent = 'No profile rules were evaluated. Measurements remain available in the structured report.';
  }
  for (const metric of report.evaluation.metrics) {
    const row = rows.insertRow();
    row.insertCell().textContent = labels[metric.metric];
    row.insertCell().textContent = number(metric.value, metric.unit);
    const bounds = [metric.bounds.min === undefined ? null : '≥ ' + metric.bounds.min,
      metric.bounds.max === undefined ? null : '≤ ' + metric.bounds.max].filter(Boolean).join(' and ');
    row.insertCell().textContent = bounds + (metric.required ? ' · required' : ' · optional');
    const cell = row.insertCell(); cell.textContent = metric.status; cell.className = 'cell-status'; cell.dataset.status = metric.status;
  }
  byId('json-report').textContent = JSON.stringify(report, null, 2);
}
function profileFromForm() {
  if (!byId('use-profile').checked) return null;
  return { version: 1, rules: {
    meanLuma: { required: true, min: byId('min-luma').valueAsNumber },
    darkFraction: { required: true, max: byId('max-dark').valueAsNumber },
    clippedFraction: { required: true, max: byId('max-clipped').valueAsNumber },
    presentationCadenceHz: { required: true, min: byId('min-cadence').valueAsNumber },
    frameWidth: { required: true, min: 320 },
    frameHeight: { required: true, min: 240 }
  } };
}
function setBusy(busy) {
  byId('start').disabled = busy; byId('cancel').disabled = !busy; byId('scene').disabled = busy;
  for (const input of document.querySelectorAll('#profile-form input')) input.disabled = busy;
}
function releaseOwned(run) {
  clearInterval(run.paintTimer); clearInterval(run.progressTimer);
  run.handle?.dispose();
  for (const track of run.stream.getTracks()) track.stop();
}
byId('profile-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (active || !byId('profile-form').reportValidity()) return;
  if (typeof canvas.captureStream !== 'function') { status('UNKNOWN', 'Synthetic capture unavailable', 'This browser does not expose canvas.captureStream. No camera fallback is used.'); return; }
  const profile = profileFromForm(), durationMs = byId('duration').valueAsNumber * 1000;
  const run = { stream: canvas.captureStream(20), abort: new AbortController(), handle: null, paintTimer: undefined, progressTimer: undefined };
  active = run; setBusy(true);
  status('RUNNING', 'Observing the local pattern', 'The demo owns this synthetic stream. The library borrows it without changing its tracks.');
  byId('source-state').textContent = 'Synthetic stream live. Library ownership: borrowed.';
  const started = performance.now();
  run.paintTimer = setInterval(paint, 35);
  run.progressTimer = setInterval(() => { byId('progress').style.width = Math.min(97, (performance.now() - started) / durationMs * 100) + '%'; }, 150);
  try {
    run.handle = observeBorrowedStream(run.stream, { profile, durationMs, signal: run.abort.signal });
    render(await run.handle.result);
  } catch (error) {
    status('UNKNOWN', 'Observation could not start', error?.code === 'INVALID_PROFILE' ? 'The explicit profile is invalid. No rule was accepted.' : 'The browser or input could not start this synthetic observation.');
    byId('json-report').textContent = JSON.stringify({ status: 'UNKNOWN', reason: error?.code === 'INVALID_PROFILE' ? 'INVALID_PROFILE' : 'SETUP_UNAVAILABLE' }, null, 2);
  } finally {
    releaseOwned(run); active = null; setBusy(false); byId('progress').style.width = '100%';
    byId('source-state').textContent = 'Demo source stopped by its owner. The library did not stop it.';
  }
});
byId('cancel').addEventListener('click', () => active?.abort.abort());
window.addEventListener('pagehide', () => {
  if (active) { active.abort.abort(); releaseOwned(active); active = null; }
});
