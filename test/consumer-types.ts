import {
  observeBorrowedStream, evaluateProfile, summarizePixels, summarizeTiming,
  type ReadinessProfile, type ObservationHandle, type ObservationReport, type Status,
  type Measurements, type ProfileEvaluation
} from '@tosundebug/vision-ready';
const profile: ReadinessProfile = {
  version: 1,
  rules: { meanLuma: { required: true, min: 50 }, presentationCadenceHz: { required: true, min: 10, warnMin: 15 } }
};
const values: Measurements = { meanLuma: 120, presentationCadenceHz: null };
const evaluation: ProfileEvaluation = evaluateProfile(values, profile);
const state: Status = evaluation.status;
declare const stream: MediaStream;
const handle: ObservationHandle = observeBorrowedStream(stream, { profile, durationMs: 5000 });
handle.result.then((report: ObservationReport) => { const status: Status = report.readiness; return status; });
handle.dispose();
const image = summarizePixels(new Uint8ClampedArray(3 * 3 * 4), 3, 3);
const timing = summarizeTiming([]);
void [state, image, timing];
