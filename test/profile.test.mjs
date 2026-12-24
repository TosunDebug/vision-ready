import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateProfile, InvalidProfileError, METRIC_NAMES } from '../dist/index.js';

const rule = (required = true, extra = {}) => ({ required, min: 40, max: 220, warnMin: 70, warnMax: 190, ...extra });
const profile = rules => ({ version: 1, rules });
test('public SSR entry evaluates profiles without browser globals', () => {
  assert.equal(typeof globalThis.document, 'undefined');
  assert.equal(evaluateProfile({ meanLuma: 120 }, profile({ meanLuma: rule() })).status, 'OK');
  assert.equal(METRIC_NAMES.length, 9);
});
test('missing and explicitly null profiles are absent and unknown', () => {
  for (const absent of [undefined, null]) {
    const report = evaluateProfile({ meanLuma: 120 }, absent);
    assert.equal(report.status, 'UNKNOWN'); assert.equal(report.profileEvaluated, false);
    assert.equal(report.reason, 'PROFILE_ABSENT'); assert.deepEqual(report.metrics, []);
  }
});
test('empty or only optional rules are valid policies but overall unknown', () => {
  for (const rules of [{}, { meanLuma: rule(false) }]) {
    const report = evaluateProfile({ meanLuma: 120 }, profile(rules));
    assert.equal(report.status, 'UNKNOWN'); assert.equal(report.profileEvaluated, true);
    assert.equal(report.reason, 'NO_REQUIRED_RULES'); assert.equal(report.requiredCount, 0);
  }
});
test('invalid top-level policy structure fails closed through public API', () => {
  for (const bad of [{}, [], '', { version: 2, rules: {} }, { version: 1 },
    { version: 1, rules: [] }, { version: 1, rules: {}, typo: true },
    { version: 1, rules: { sensorFps: rule() } }]) {
    assert.throws(() => evaluateProfile({ meanLuma: 120 }, bad), error => error instanceof InvalidProfileError && error.code === 'INVALID_PROFILE');
  }
});
test('missing/invalid required flags, empty and misspelled bounds are invalid', () => {
  for (const bad of [{}, { required: true }, { min: 5 }, { required: 1, min: 5 },
    { required: true, minimum: 5 }, { required: true, min: undefined }, { required: true, min: 100, max: 50 }]) {
    assert.throws(() => evaluateProfile({ meanLuma: 120 }, profile({ meanLuma: bad })), /INVALID_PROFILE/);
  }
});
test('nonfinite, out-of-domain and inconsistent warning thresholds are invalid', () => {
  for (const bad of [rule(true, { min: NaN }), rule(true, { max: Infinity }), rule(true, { warnMin: -Infinity }),
    rule(true, { min: -1 }), rule(true, { max: 256 }), rule(true, { warnMin: 30 }),
    rule(true, { warnMax: 230 }), rule(true, { warnMin: 180, warnMax: 90 })]) {
    assert.throws(() => evaluateProfile({}, profile({ meanLuma: bad })), /INVALID_PROFILE/);
  }
  assert.throws(() => evaluateProfile({}, profile({ darkFraction: { required: true, max: 1.1 } })), /INVALID_PROFILE/);
  assert.throws(() => evaluateProfile({}, profile({ frameWidth: { required: true, min: 10.5 } })), /INVALID_PROFILE/);
});
test('inclusive hard boundaries and warning bands stay distinct', () => {
  const p = profile({ meanLuma: rule() });
  for (const [value, status] of [[39, 'FAIL'], [40, 'WARN'], [69, 'WARN'], [70, 'OK'],
    [190, 'OK'], [191, 'WARN'], [220, 'WARN'], [221, 'FAIL']]) {
    assert.equal(evaluateProfile({ meanLuma: value }, p).status, status);
  }
});
test('one-sided bounds are explicit and do not create invented defaults', () => {
  const p = profile({ presentationCadenceHz: { required: true, min: 10, warnMin: 15 } });
  assert.equal(evaluateProfile({ presentationCadenceHz: 9 }, p).status, 'FAIL');
  assert.equal(evaluateProfile({ presentationCadenceHz: 12 }, p).status, 'WARN');
  assert.equal(evaluateProfile({ presentationCadenceHz: 60 }, p).status, 'OK');
});
test('missing, nonfinite and invalid measurement values are unknown', () => {
  const p = profile({ meanLuma: rule() });
  for (const value of [undefined, null, NaN, Infinity, -1, 256, '120']) {
    const report = evaluateProfile({ meanLuma: value }, p);
    assert.equal(report.status, 'UNKNOWN'); assert.equal(report.metrics[0].value, null);
  }
  for (const key of ['frameWidth', 'frameHeight', 'presentationCadenceHz']) {
    assert.equal(evaluateProfile({ [key]: 0 }, profile({ [key]: { required: true, min: 0 } })).status, 'UNKNOWN');
  }
});
test('known required failure precedes unknown; unknown prevents OK or WARN', () => {
  const p = profile({ meanLuma: rule(), presentationCadenceHz: { required: true, min: 10 } });
  assert.equal(evaluateProfile({ meanLuma: 10, presentationCadenceHz: null }, p).status, 'FAIL');
  assert.equal(evaluateProfile({ meanLuma: 50, presentationCadenceHz: null }, p).status, 'UNKNOWN');
  assert.equal(evaluateProfile({ meanLuma: 120, presentationCadenceHz: null }, p).status, 'UNKNOWN');
  assert.equal(evaluateProfile({ meanLuma: 50, presentationCadenceHz: 20 }, p).status, 'WARN');
});
test('optional failure stays visible but does not override passed required rules', () => {
  const p = profile({ meanLuma: rule(false), presentationCadenceHz: { required: true, min: 10 } });
  const report = evaluateProfile({ meanLuma: 10, presentationCadenceHz: 20 }, p);
  assert.equal(report.status, 'OK'); assert.equal(report.scope, 'required_rules_only');
  assert.equal(report.metrics.find(metric => metric.metric === 'meanLuma').status, 'FAIL');
  assert.equal(report.requiredCount, 1);
});
test('report is serializable and changing its bounds does not mutate caller policy', () => {
  const p = profile({ meanLuma: rule() });
  const report = evaluateProfile({ meanLuma: 120 }, p);
  report.metrics[0].bounds.min = 0;
  assert.equal(p.rules.meanLuma.min, 40);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
});
