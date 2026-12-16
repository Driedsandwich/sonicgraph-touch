import { parseExpression } from './expression.js';

const finite = Number.isFinite;
const midpoint = (left, right) => left + (right - left) / 2;
const opposite = (a, b) => (a < 0 && b > 0) || (a > 0 && b < 0);
const roundoff = value => Math.max(Number.MIN_VALUE, 8 * Number.EPSILON * Math.abs(value));

function settingsFor({ xmin = -5, xmax = 5, samples = 4097, xTolerance, yTolerance = 1e-9 } = {}) {
  const width = xmax - xmin;
  if (!finite(xmin) || !finite(xmax) || !finite(width) || width <= 0) {
    throw new RangeError('xmin and xmax must define an increasing finite range');
  }
  if (!Number.isInteger(samples) || samples < 3 || samples > 100001) {
    throw new RangeError('samples must be an integer between 3 and 100001');
  }
  const xStep = width / (samples - 1);
  xTolerance ??= Math.max(Number.MIN_VALUE, width * 1e-12);
  if (!finite(xTolerance) || xTolerance <= 0 || !finite(yTolerance) || yTolerance <= 0) {
    throw new RangeError('xTolerance and yTolerance must be positive finite numbers');
  }
  return { xmin, xmax, samples, xStep, xTolerance, yTolerance };
}

function position(left, right, x = midpoint(left, right)) {
  return {
    x,
    xError: Math.max(x - left, right - x, Number.MIN_VALUE, Math.abs(x) * Number.EPSILON)
  };
}

function feature(evaluate, left, right, x, scale = 0) {
  const estimate = position(left, right, x);
  const y = evaluate(estimate.x);
  const yError = Math.max(roundoff(y), roundoff(scale), ...[left, right]
    .map(evaluate).filter(finite)
    .map(value => Math.min(Number.MAX_VALUE, Math.abs(value - y))));
  return { ...estimate, y, yError };
}

// The predicate must have different answers at the supplied endpoints.
function transition(left, right, predicate, xTolerance) {
  const leftState = predicate(left);
  for (let i = 0; i < 100 && right - left > xTolerance; i++) {
    const x = midpoint(left, right);
    if (x === left || x === right) break;
    if (predicate(x) === leftState) left = x;
    else right = x;
  }
  return { left, right, estimate: position(left, right) };
}

function close(a, b) {
  return Math.abs(a.x - b.x) <= a.xError + b.xError;
}

function distinct(points) {
  const result = [];
  for (const point of points.sort((a, b) => a.x - b.x)) {
    const previous = result.at(-1);
    if (!previous || !close(previous, point)) result.push(point);
    else if (point.xError < previous.xError) result[result.length - 1] = point;
  }
  return result;
}

function sample(evaluate, settings) {
  const { xmin, xmax, samples, xStep } = settings;
  let previous = -Infinity;
  return Array.from({ length: samples }, (_, index) => {
    const x = index === samples - 1 ? xmax : xmin + index * xStep;
    if (x <= previous) throw new RangeError('The sampling grid needs distinct x values');
    previous = x;
    const y = evaluate(x);
    return { x, y: finite(y) ? y : null };
  });
}

function crossing(evaluate, a, b, xTolerance) {
  let { x: left, y: yLeft } = a;
  let { x: right, y: yRight } = b;
  const scale = Math.max(Math.abs(yLeft), Math.abs(yRight));
  const target = Math.min(xTolerance, (right - left) / 1024);
  for (let i = 0; i < 100 && right - left > target; i++) {
    const x = midpoint(left, right);
    if (x === left || x === right) break;
    const y = evaluate(x);
    if (!finite(y)) return { invalid: x, left, right };
    if (y === 0) return { root: feature(evaluate, x, x, x, scale) };
    if (opposite(yLeft, y)) {
      right = x;
      yRight = y;
    } else {
      left = x;
      yLeft = y;
    }
  }
  const magnitude = Math.max(Math.abs(yLeft), Math.abs(yRight));
  if (magnitude <= 0.05 * scale) {
    const root = feature(evaluate, left, right, undefined, scale);
    if (finite(root.y)) return { root };
    return { invalid: root.x, left, right };
  }
  return {
    discontinuity: {
      type: magnitude / scale > 8 ? 'pole' : 'suspected',
      ...position(left, right)
    }
  };
}

// A local extremum is bracketed by secants of opposite sign. Comparing the
// two interior values tests the sign of a shorter secant as the bracket closes.
function refineExtremum(evaluate, left, right, direction, xTolerance) {
  const yLeft = evaluate(left);
  const yRight = evaluate(right);
  let scale = Math.max(Math.abs(yLeft), Math.abs(yRight));
  for (let i = 0; i < 100 && right - left > xTolerance; i++) {
    const a = left + (right - left) / 3;
    const b = right - (right - left) / 3;
    if (a === left || b === right || a >= b) break;
    const fa = evaluate(a);
    const fb = evaluate(b);
    if (!finite(fa) || !finite(fb)) {
      return { invalid: finite(fa) ? b : a, left, right };
    }
    scale = Math.max(scale, Math.abs(fa), Math.abs(fb));
    if (fa === fb) {
      // Keep the current bracket when values across it are numerically flat.
      const localNoise = roundoff(fa);
      const changes = [evaluate(left), evaluate(right)].map(y => Math.abs(y - fa));
      if (Math.max(...changes) <= localNoise) break;
      left = a;
      right = b;
    } else if (direction * fa > direction * fb) {
      right = b;
    } else {
      left = a;
    }
  }
  const point = feature(evaluate, left, right, undefined, scale);
  return finite(point.y) ? { point } : { invalid: point.x, left, right };
}

function topology(points, evaluate, settings, inheritedCuts = new Map()) {
  const { xTolerance } = settings;
  const cuts = new Map(inheritedCuts);
  const undefinedRegions = [];
  const discontinuities = [];
  const crossingRoots = [];
  const isDefined = x => finite(evaluate(x));

  function gap(first, last, left, right) {
    const from = left && transition(left.x, first, isDefined, xTolerance);
    const to = right && transition(last, right.x, isDefined, xTolerance);
    const start = from ? from.estimate : position(first, first);
    const end = to ? to.estimate : position(last, last);
    const region = { start, end };
    undefinedRegions.push(region);
    const nearbyScale = Math.max(Math.abs(left?.y ?? 0), Math.abs(right?.y ?? 0));
    const grows = near => nearbyScale > 0 && Math.abs(evaluate(near)) / nearbyScale > 8;
    const pole = Boolean(from && grows(from.left) || to && grows(to.right));
    if (from && to && (to.left - from.right <= xTolerance || close(start, end))) {
      discontinuities.push({ type: pole ? 'pole' : 'hole', ...position(from.left, to.right) });
    } else if ((!from || !to) && first === last && pole) {
      discontinuities.push({ type: 'pole', ...position(from?.left ?? first, to?.right ?? last, first) });
    }
    return region;
  }

  for (let i = 0; i < points.length; i++) {
    if (finite(points[i].y)) continue;
    const first = i;
    while (i + 1 < points.length && !finite(points[i + 1].y)) i++;
    const region = gap(points[first].x, points[i].x, points[first - 1], points[i + 1]);
    if (first > 0) cuts.set(first - 1, region);
    if (i + 1 < points.length) cuts.set(i, region);
  }

  function addDiscontinuity(index, item) {
    discontinuities.push(item);
    const endpoint = { x: item.x, xError: item.xError };
    cuts.set(index, { start: endpoint, end: endpoint });
  }

  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (cuts.has(i) || !finite(a.y) || !finite(b.y) || !opposite(a.y, b.y)) continue;
    const result = crossing(evaluate, a, b, xTolerance);
    if (result.root) crossingRoots.push(result.root);
    else if (result.discontinuity) addDiscontinuity(i, result.discontinuity);
    else cuts.set(i, gap(result.invalid, result.invalid, a, b));
  }

  // Probe sampled turns for narrow domain gaps and equal-sign poles.
  for (let i = 1; i + 1 < points.length; i++) {
    const [a, b, c] = [points[i - 1], points[i], points[i + 1]];
    if (cuts.has(i - 1) || cuts.has(i) || ![a.y, b.y, c.y].every(finite)) continue;
    const high = b.y >= Math.max(a.y, c.y) && b.y > Math.min(a.y, c.y);
    const low = b.y <= Math.min(a.y, c.y) && b.y < Math.max(a.y, c.y);
    if (!high && !low) continue;
    const turn = refineExtremum(evaluate, a.x, c.x, high ? 1 : -1, xTolerance);
    if (!turn.point) {
      const index = turn.invalid < b.x ? i - 1 : i;
      cuts.set(index, gap(turn.invalid, turn.invalid, points[index], points[index + 1]));
      continue;
    }
    if (opposite(a.y, b.y) || opposite(b.y, c.y)
        || Math.abs(b.y) < Math.max(Math.abs(a.y), Math.abs(c.y))) continue;
    const { x, xError } = turn.point;
    const skirt = factor => Math.max(
      Math.abs(evaluate(Math.max(a.x, x - factor * xError))),
      Math.abs(evaluate(Math.min(c.x, x + factor * xError)))
    );
    const near = skirt(4);
    if (near / Math.abs(b.y) > 16 && near / skirt(64) > 4) {
      addDiscontinuity(x < b.x ? i - 1 : i, { type: 'pole', x, xError });
    }
  }

  return { cuts, undefinedRegions: undefinedRegions.sort((a, b) => a.start.x - b.start.x),
    discontinuities: distinct(discontinuities), crossingRoots };
}

function slopeRuns(points, first, last) {
  const runs = [];
  for (let i = first; i < last; i++) {
    const a = points[i].y;
    const b = points[i + 1].y;
    const sign = b > a ? 1 : b < a ? -1 : 0;
    const previous = runs.at(-1);
    if (previous?.sign === sign) previous.last = i;
    else runs.push({ sign, first: i, last: i });
  }
  // A single level secant between moving samples can straddle an extremum.
  return runs.filter((run, i) => run.sign !== 0 || run.first !== run.last
    || i === 0 || i === runs.length - 1);
}

const trend = sign => ['decreasing', 'constant', 'increasing'][sign + 1];

function features(points, evaluate, settings, inheritedCuts) {
  const { xTolerance, yTolerance } = settings;
  const { cuts, undefinedRegions, discontinuities, crossingRoots } =
    topology(points, evaluate, settings, inheritedCuts);
  const roots = crossingRoots;
  const zeroIntervals = [];
  const extrema = [];
  const monotonicIntervals = [];

  function checkEndpoint(point, neighbor) {
    if (!finite(point.y) || point.y === 0 || !finite(neighbor.y)) return;
    const estimate = position(point.x, point.x);
    const yError = Math.abs(neighbor.y - point.y)
      * (estimate.xError / Math.abs(neighbor.x - point.x));
    if (Math.abs(point.y) <= yTolerance && Math.abs(point.y) <= yError) {
      roots.push({ ...estimate, y: point.y, yError });
    }
  }

  if (!cuts.has(0)) checkEndpoint(points[0], points[1]);
  if (!cuts.has(points.length - 2)) checkEndpoint(points.at(-1), points.at(-2));

  function analyzeRun(first, last) {
    const start = cuts.get(first - 1)?.end ?? position(points[first].x, points[first].x);
    const end = cuts.get(last)?.start ?? position(points[last].x, points[last].x);
    for (let i = first; i <= last; i++) {
      if (points[i].y !== 0) continue;
      const zeroStart = i;
      while (i < last && points[i + 1].y === 0) i++;
      if (i === zeroStart) {
        roots.push(feature(evaluate, points[i].x, points[i].x));
      } else {
        const isZero = x => evaluate(x) === 0;
        zeroIntervals.push({
          start: zeroStart === first ? start
            : transition(points[zeroStart - 1].x, points[zeroStart].x, isZero, xTolerance).estimate,
          end: i === last ? end
            : transition(points[i].x, points[i + 1].x, isZero, xTolerance).estimate
        });
      }
    }

    const runs = slopeRuns(points, first, last);
    if (!runs.length) return;
    let beginning = start;
    let previous = runs[0];
    for (const run of runs.slice(1)) {
      if (previous.sign === run.sign) {
        previous = run;
        continue;
      }
      let boundary;
      if (previous.sign && run.sign) {
        const a = points[previous.last];
        const b = points[run.first + 1];
        const result = refineExtremum(evaluate, a.x, b.x, previous.sign, xTolerance);
        if (result.point) {
          const point = result.point;
          extrema.push({ type: previous.sign > 0 ? 'maximum' : 'minimum', ...point });
          boundary = { x: point.x, xError: point.xError };
          // Split a coarse extremum bracket to recover narrow pairs of roots.
          let split = false;
          for (const side of [a, b]) {
            if (!opposite(side.y, point.y)) continue;
            split = true;
            const [left, right] = side.x < point.x ? [side, point] : [point, side];
            const extra = crossing(evaluate, left, right, xTolerance);
            if (extra.root) roots.push(extra.root);
          }
          const onZeroInterval = zeroIntervals.some(interval =>
            point.x >= interval.start.x - interval.start.xError
            && point.x <= interval.end.x + interval.end.xError);
          // A tangency needs evidence at the local numerical resolution too.
          if (!split && !onZeroInterval && Math.abs(point.y) <= Math.min(yTolerance, point.yError)) {
            roots.push(point);
          }
        }
      } else {
        const a = points[previous.last];
        const b = points[run.first + 1];
        const level = points[run.first].y;
        boundary = transition(a.x, b.x, x => evaluate(x) === level, xTolerance).estimate;
      }
      boundary ??= position(points[previous.last].x, points[run.first + 1].x);
      monotonicIntervals.push({ type: trend(previous.sign), start: beginning, end: boundary });
      beginning = boundary;
      previous = run;
    }
    monotonicIntervals.push({ type: trend(previous.sign), start: beginning, end });
  }

  for (let i = 0; i < points.length; i++) {
    if (!finite(points[i].y)) continue;
    const first = i;
    while (i + 1 < points.length && !cuts.has(i) && finite(points[i + 1].y)) i++;
    analyzeRun(first, i);
  }
  return { roots: distinct(roots), zeroIntervals, extrema, monotonicIntervals,
    undefinedRegions, discontinuities, cuts };
}

/** Sample the curves and retain the evaluators for interactive exploration. */
export function analyze(expr, options = {}) {
  const settings = settingsFor(options);
  const evaluate = parseExpression(expr);
  const compare = options.with === undefined ? null : parseExpression(options.with);
  const samples = sample(evaluate, settings);
  const { cuts, ...primary } = features(samples, evaluate, settings);
  const { xmin, xmax, xStep, xTolerance, yTolerance } = settings;
  const report = {
    range: { xmin, xmax },
    sampling: { samples: settings.samples, xStep, xTolerance, yTolerance },
    ...primary,
    intersections: [],
    coincidentIntervals: []
  };

  let comparison = null;
  if (compare) {
    const otherSamples = sample(compare, settings);
    const other = topology(otherSamples, compare, settings);
    const difference = x => evaluate(x) - compare(x);
    const differenceSamples = sample(difference, settings);
    const knownCuts = new Map([...cuts, ...other.cuts]);
    const shared = features(differenceSamples, difference, settings, knownCuts);
    report.intersections = shared.roots.map(point => {
      const intersection = feature(evaluate, Math.max(xmin, point.x - point.xError),
        Math.min(xmax, point.x + point.xError), point.x);
      return { ...intersection, xError: point.xError,
        yError: Math.max(intersection.yError, Math.abs(point.y)) };
    });
    report.coincidentIntervals = shared.zeroIntervals;
    comparison = { samples: otherSamples, cuts: other.cuts };
  }
  return { report, samples, evaluate, compare, cuts, comparison };
}

/** Get a JSON-serializable numerical report. */
export function describe(expr, options = {}) {
  return analyze(expr, options).report;
}
