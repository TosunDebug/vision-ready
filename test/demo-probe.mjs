import { createRequire } from 'node:module';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createDemoServer } from '../demo/server.mjs';
const require = createRequire(import.meta.url);
const modulePath = process.argv[2] ?? path.dirname(require.resolve('playwright/package.json'));
const outputPath = process.argv[3] ?? path.resolve('results/demo.json');
await mkdir(path.dirname(outputPath), { recursive: true });
const { chromium } = require(modulePath);
const result = { kind: 'synthetic_demo_smoke', at: new Date().toISOString(), checks: [], reports: [],
  externalPageRequests: [], pageErrors: [], physicalCameraTested: false, permissionGrantCalls: 0, cleanup: {} };
const check = (name, pass) => result.checks.push({ name, pass: !!pass });
const server = createDemoServer();
let browser, context;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch({ headless: true });
  result.browser = browser.version();
  context = await browser.newContext({ viewport: { width: 1365, height: 1000 } });
  const page = await context.newPage();
  page.on('pageerror', error => result.pageErrors.push(error.message));
  await page.route('**/*', route => {
    if (new URL(route.request().url()).origin !== origin) { result.externalPageRequests.push(route.request().url()); return route.abort(); }
    return route.continue();
  });
  await page.addInitScript(() => {
    globalThis.syntheticGetUserMediaCalls = 0;
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true,
      value() { globalThis.syntheticGetUserMediaCalls++; throw new Error('NO_PHYSICAL_MEDIA'); } });
  });
  await page.goto(origin + '/demo/');
  check('initial state explicitly not run', await page.locator('#overall').textContent() === 'NOT RUN');
  check('alpha support limit visible', (await page.locator('.support').textContent()).includes('Synthetic Chromium'));
  await page.screenshot({ path: path.join(path.dirname(outputPath), path.basename(outputPath, '.json') + '-desktop-initial.png'), fullPage: true });
  async function observe(scene, duration, withProfile) {
    await page.locator('#scene').selectOption(scene);
    await page.locator('#duration').fill(String(duration));
    if (withProfile) await page.locator('#use-profile').check(); else await page.locator('#use-profile').uncheck();
    await page.locator('#start').click();
    await page.waitForFunction(() => !document.getElementById('start').disabled &&
      document.getElementById('json-report').textContent.startsWith('{'), undefined, { timeout: 15000 });
    const report = JSON.parse(await page.locator('#json-report').textContent());
    result.reports.push({ scene, withProfile, report }); return report;
  }
  const normal = await observe('pattern', 5, true);
  check('normal observation completed with sufficient samples', normal.completion === 'complete' && normal.sampleCount >= 6);
  check('normal demo evaluates every configured rule as required', normal.profileEvaluated && normal.evaluation.metrics.length === 6 && normal.evaluation.metrics.every(metric => metric.required));
  check('normal status is consistent with required metric results', normal.readiness !== 'OK' || normal.evaluation.metrics.every(metric => metric.status === 'OK'));
  check('normal source/sample dimensions stay separate', normal.sourceDimensions?.width === 320 && normal.lastSample?.width === 64);
  const dark = await observe('dark', 2.5, true);
  check('dark generated scene fails explicit luma/fraction policy', dark.readiness === 'FAIL' && dark.evaluation.metrics.some(metric => metric.metric === 'meanLuma' && metric.status === 'FAIL'));
  check('demo owns final synthetic cleanup', (await page.locator('#source-state').textContent()).includes('stopped by its owner'));
  await page.screenshot({ path: path.join(path.dirname(outputPath), path.basename(outputPath, '.json') + '-desktop-result.png'), fullPage: true });
  const absent = await observe('pattern', 2.5, false);
  check('unchecked profile is unknown and unevaluated', absent.readiness === 'UNKNOWN' && absent.profileEvaluated === false && absent.evaluation.reason === 'PROFILE_ABSENT');
  await page.locator('#use-profile').check();
  await page.locator('#duration').fill('5'); await page.locator('#start').click();
  await page.waitForTimeout(500); await page.locator('#cancel').click();
  await page.waitForFunction(() => !document.getElementById('start').disabled, undefined, { timeout: 5000 });
  const cancelled = JSON.parse(await page.locator('#json-report').textContent());
  result.reports.push({ scene: 'pattern', cancelled: true, report: cancelled });
  check('cancel returns unknown terminal report', cancelled.completion === 'aborted' && cancelled.readiness === 'UNKNOWN');
  check('cancel invalidates measured values', Object.values(cancelled.measurements).every(value => value === null));
  check('controls restored after cancellation', await page.locator('#cancel').isDisabled() && !(await page.locator('#scene').isDisabled()));
  await page.setViewportSize({ width: 390, height: 844 });
  check('mobile layout has no document overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.screenshot({ path: path.join(path.dirname(outputPath), path.basename(outputPath, '.json') + '-mobile.png'), fullPage: true });
  check('physical camera calls stay zero', await page.evaluate(() => globalThis.syntheticGetUserMediaCalls) === 0);
  check('external page requests stay zero', result.externalPageRequests.length === 0);
  check('page errors stay zero', result.pageErrors.length === 0);
} catch (error) {
  result.unexpectedError = { name: error.name, message: error.message };
} finally {
  if (context) { await context.close(); result.cleanup.contextClosed = true; }
  if (browser) { await browser.close(); result.cleanup.browserClosed = true; }
  await new Promise(resolve => server.close(resolve)); result.cleanup.serverClosed = true;
  result.status = !result.unexpectedError && result.checks.length === 16 && result.checks.every(check => check.pass) ? 'PASS' : 'FAIL';
  await writeFile(outputPath, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ status: result.status, checks: result.checks.length, passed: result.checks.filter(check => check.pass).length }));
  if (result.status !== 'PASS') process.exitCode = 1;
}
