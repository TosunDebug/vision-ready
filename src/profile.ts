import { aggregateRequired, type Status } from './core.js';

export const METRIC_NAMES = [
  'meanLuma', 'lumaStdDev', 'darkFraction', 'clippedFraction', 'relativeDetail',
  'frameWidth', 'frameHeight', 'presentationCadenceHz', 'intervalStdDevMs'
] as const;
export type MetricName = typeof METRIC_NAMES[number];
export type Measurements = Readonly<Partial<Record<MetricName, number | null>>>;
export interface MetricRule {
  readonly required: boolean;
  readonly min?: number;
  readonly max?: number;
  readonly warnMin?: number;
  readonly warnMax?: number;
}
export interface ReadinessProfile {
  readonly version: 1;
  readonly rules: Readonly<Partial<Record<MetricName, MetricRule>>>;
}
export interface MetricEvaluation {
  metric: MetricName; value: number | null; unit: string; required: boolean;
  status: Status; reason: 'IN_RANGE' | 'OUT_OF_RANGE' | 'WARNING_RANGE' | 'MEASUREMENT_UNKNOWN';
  bounds: MetricRule;
}
export interface ProfileEvaluation {
  status: Status; profileEvaluated: boolean; requiredCount: number;
  scope: 'required_rules_only';
  reason: 'PROFILE_ABSENT' | 'NO_REQUIRED_RULES' | 'REQUIRED_FAILURE' | 'REQUIRED_UNKNOWN' | 'REQUIRED_WARNING' | 'REQUIRED_RULES_PASSED';
  metrics: MetricEvaluation[];
}
export class InvalidProfileError extends TypeError {
  readonly code = 'INVALID_PROFILE';
  constructor() { super('INVALID_PROFILE: expected a version 1 profile with explicit finite rules.'); this.name = 'InvalidProfileError'; }
}
const units: Record<MetricName, string> = {
  meanLuma: 'encoded_luma', lumaStdDev: 'encoded_luma', darkFraction: 'fraction',
  clippedFraction: 'fraction', relativeDetail: 'encoded_luma_squared',
  frameWidth: 'px', frameHeight: 'px', presentationCadenceHz: 'Hz', intervalStdDevMs: 'ms'
};
function record(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
function domain(metric: MetricName, value: number, measurement: boolean): boolean {
  if (!Number.isFinite(value) || value < 0) return false;
  if ((metric === 'darkFraction' || metric === 'clippedFraction') && value > 1) return false;
  if ((metric === 'meanLuma' || metric === 'lumaStdDev') && value > 255) return false;
  if (metric === 'frameWidth' || metric === 'frameHeight') return Number.isInteger(value) && (!measurement || value > 0);
  if (metric === 'presentationCadenceHz' && measurement) return value > 0;
  return true;
}
/** Validates and snapshots a JSON-shaped profile. Internal browser setup also uses this. */
export function normalizeProfile(profile: unknown): ReadinessProfile | null {
  if (profile === undefined || profile === null) return null;
  const invalid = (): never => { throw new InvalidProfileError(); };
  if (!record(profile) || Object.keys(profile).some(key => !['version', 'rules'].includes(key)) ||
      !own(profile, 'version') || profile.version !== 1 || !own(profile, 'rules') || !record(profile.rules)) return invalid();
  const rules: Partial<Record<MetricName, MetricRule>> = {};
  for (const [key, value] of Object.entries(profile.rules)) {
    if (!(METRIC_NAMES as readonly string[]).includes(key) || !record(value)) return invalid();
    const metric = key as MetricName;
    if (Object.keys(value).some(field => !['required', 'min', 'max', 'warnMin', 'warnMax'].includes(field)) ||
        !own(value, 'required') || typeof value.required !== 'boolean' || (!own(value, 'min') && !own(value, 'max'))) return invalid();
    for (const field of ['min', 'max', 'warnMin', 'warnMax']) {
      if (own(value, field) && (typeof value[field] !== 'number' || !domain(metric, value[field] as number, false))) return invalid();
    }
    const minimum = own(value, 'min') ? value.min as number : -Infinity;
    const maximum = own(value, 'max') ? value.max as number : Infinity;
    if (minimum > maximum) return invalid();
    const warnMinimum = own(value, 'warnMin') ? value.warnMin as number : minimum;
    const warnMaximum = own(value, 'warnMax') ? value.warnMax as number : maximum;
    if (warnMinimum < minimum || warnMaximum > maximum || warnMinimum > warnMaximum) return invalid();
    const rule: { required: boolean; min?: number; max?: number; warnMin?: number; warnMax?: number } = { required: value.required };
    for (const field of ['min', 'max', 'warnMin', 'warnMax'] as const) if (own(value, field)) rule[field] = value[field] as number;
    rules[metric] = Object.freeze(rule);
  }
  return Object.freeze({ version: 1, rules: Object.freeze(rules) });
}
export function evaluateProfile(measurements: Measurements, profile?: ReadinessProfile | null): ProfileEvaluation {
  const normalized = normalizeProfile(profile);
  if (!record(measurements)) throw new TypeError('INVALID_MEASUREMENTS');
  if (!normalized) return { status: 'UNKNOWN', reason: 'PROFILE_ABSENT', profileEvaluated: false,
    requiredCount: 0, scope: 'required_rules_only', metrics: [] };
  const metrics: MetricEvaluation[] = [];
  for (const metric of METRIC_NAMES) {
    const rule = normalized.rules[metric];
    if (!rule) continue;
    const input = own(measurements, metric) ? measurements[metric] : null;
    const value = typeof input === 'number' && domain(metric, input, true) ? input : null;
    const minimum = rule.min ?? -Infinity, maximum = rule.max ?? Infinity;
    let status: Status, reason: MetricEvaluation['reason'];
    if (value === null) { status = 'UNKNOWN'; reason = 'MEASUREMENT_UNKNOWN'; }
    else if (value < minimum || value > maximum) { status = 'FAIL'; reason = 'OUT_OF_RANGE'; }
    else if (value < (rule.warnMin ?? minimum) || value > (rule.warnMax ?? maximum)) { status = 'WARN'; reason = 'WARNING_RANGE'; }
    else { status = 'OK'; reason = 'IN_RANGE'; }
    metrics.push({ metric, value, unit: units[metric], required: rule.required, status, reason, bounds: { ...rule } });
  }
  const requiredCount = metrics.filter(metric => metric.required).length;
  const status = aggregateRequired(metrics);
  const reason: ProfileEvaluation['reason'] = requiredCount === 0 ? 'NO_REQUIRED_RULES'
    : status === 'FAIL' ? 'REQUIRED_FAILURE' : status === 'UNKNOWN' ? 'REQUIRED_UNKNOWN'
    : status === 'WARN' ? 'REQUIRED_WARNING' : 'REQUIRED_RULES_PASSED';
  return { status, reason, profileEvaluated: true, requiredCount, scope: 'required_rules_only', metrics };
}
