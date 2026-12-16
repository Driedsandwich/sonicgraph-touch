const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const formatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, useGrouping: false });

export function formatNumber(value) {
  const magnitude = Math.abs(value);
  return magnitude >= 1e6 || (magnitude > 0 && magnitude < 0.005)
    ? value.toExponential(1) : formatter.format(value === 0 ? 0 : value);
}

export function cueEvents(report) {
  return [
    ...report.intersections.map(point => ({ kind: 'intersection', point })),
    ...report.roots.map(point => ({ kind: 'root', point })),
    ...report.extrema.map(point => ({ kind: point.type, point }))
  ];
}

export function cueDistance(report) {
  return Math.max(2 * report.sampling.xStep, (report.range.xmax - report.range.xmin) / 180);
}

export function nearbyEvents(events, x, radius) {
  return events.filter(({ point }) => Math.abs(point.x - x) <= radius + point.xError)
    .sort((a, b) => Math.abs(a.point.x - x) - Math.abs(b.point.x - x));
}

export function crossedEvents(events, from, to) {
  return events.filter(({ point: { x } }) =>
    from < to ? from < x && x <= to : to <= x && x < from);
}

function inInterval(x, { start, end }) {
  return x >= start.x && x <= end.x;
}

export function cursorState(analysis, requestedX, radius = cueDistance(analysis.report),
  events = cueEvents(analysis.report)) {
  if (!Number.isFinite(requestedX)) throw new TypeError('Cursor x must be finite');
  if (!Number.isFinite(radius) || radius < 0) throw new RangeError('Cue radius must be finite and nonnegative');
  const { report, evaluate } = analysis;
  const { xmin, xmax } = report.range;
  const x = clamp(requestedX, xmin, xmax);
  const rawY = evaluate(x);
  const discontinuity = report.discontinuities.find(point => Math.abs(point.x - x) <= point.xError);
  const y = !discontinuity && Number.isFinite(rawY) ? rawY : null;
  const here = formatNumber(x);
  if (y === null) {
    const text = discontinuity?.type === 'pole'
      ? `Near a vertical asymptote at x = ${formatNumber(discontinuity.x)}.`
      : `Undefined at x = ${here}.`;
    return { x, y, slope: 'unknown', nearby: [], caption: text };
  }

  const interval = report.monotonicIntervals.find(item => inInterval(x, item));
  const turning = report.extrema.some(point => Math.abs(point.x - x) <= point.xError);
  const slopes = { increasing: 'rising', decreasing: 'falling', constant: 'level' };
  const slope = turning ? 'turning' : (slopes[interval?.type] ?? 'unknown');
  const nearby = nearbyEvents(events, x, radius);
  const event = nearby[0];
  let detail;
  if (event) {
    const at = formatNumber(event.point.x);
    if (event.kind === 'root') {
      const touches = report.extrema.some(point =>
        Math.abs(point.x - event.point.x) <= point.xError + event.point.xError);
      detail = `${touches ? 'touching' : 'crossing'} the x-axis at x = ${at}`;
    } else if (event.kind === 'intersection') {
      detail = `intersecting the second curve at x = ${at}`;
    } else {
      detail = turning ? `local ${event.kind} at x = ${at}, y = ${formatNumber(y)}`
        : `near a local ${event.kind} at x = ${at}`;
    }
  } else if (report.coincidentIntervals.some(item => inInterval(x, item))) {
    detail = `coinciding with the second curve at x = ${here}`;
  } else if (report.zeroIntervals.some(item => inInterval(x, item))) {
    detail = `on the x-axis at x = ${here}`;
  } else {
    detail = `at x = ${here}, y = ${formatNumber(y)}`;
  }
  const text = slope === 'unknown' || turning ? detail : `${slope}, ${detail}`;
  return { x, y, slope, nearby, caption: text[0].toUpperCase() + text.slice(1) + '.' };
}

/** Return a short English description of the current point. */
export function captionAt(analysis, x) {
  return cursorState(analysis, x).caption;
}

/** Read a caption where the browser exposes speech synthesis. */
export function speakCaption(text) {
  try {
    const speech = globalThis.speechSynthesis;
    const Utterance = globalThis.SpeechSynthesisUtterance;
    if (!speech || typeof Utterance !== 'function') return false;
    const utterance = new Utterance(text);
    utterance.lang = 'en';
    speech.cancel();
    speech.speak(utterance);
    return true;
  } catch {
    return false;
  }
}
