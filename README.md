# SonicGraph Core

SonicGraph Core is a dependency-free JavaScript ES module and demo for exploring
one-variable graphs by sound, captions, speech, and optional vibration. It is
designed for a student hackathon with blind and low-vision learners in mind.
Sonification tools for reading graphs already exist. Specific projects and
feature comparisons are unverified here.

## Run the demo

Serve this directory with a static HTTP server and open `demo.html` in a
browser. For example, with Python 3 installed, run this from the project directory.

```sh
python3 -m http.server --bind 127.0.0.1 8000
```

Open `http://127.0.0.1:8000/demo.html`. Enter an expression and, optionally,
a second expression. Activate **Update graph**. Tab to **Graph cursor**, use the
arrow keys to explore the default range from −5 to 5, and use Home or End to jump
to either end. **Play sweep** starts a six-second left-to-right pass. Activate
**Stop sweep** to interrupt it. **Read caption** speaks the current English
caption when speech synthesis is available. The canvas shows both curves when
a second expression is supplied.

The graph tone uses exponential pitch from 220 to 880 Hz, stereo pan from
left to right, and different mixes of overtones for rising and falling stretches.
The scale uses the 5th and 95th percentiles of sampled y values as its endpoints
and clamps pitch beyond them. The graph tone goes quiet at undefined points.
The four cue patterns use these frequencies in Hz.

| Feature | Notes in order |
| --- | --- |
| Root | 660, 880 |
| Local minimum | 587, 440, 587 |
| Local maximum | 784, 988, 784 |
| Intersection | 523, 784, 1047 |

Chrome on Android is the only documented target for vibration. The code
checks for `navigator.vibrate` and skips calls when support is absent.
Browser audio, speech, and physical vibration are unverified on actual
devices in the build environment.

## Expressions

Use `x`, decimal or scientific literals, `pi`, and `e`. The supported
operators are `+`, `-` or `−`, `*`, `/`, and `^`. Powers associate
right to left and bind more tightly than unary minus, so `-x^2` means
`-(x^2)`. Implicit multiplication shares precedence with explicit
multiplication. Examples include `2x`, `3(x+1)`, and `2sin(x)`.
Use a space or `*` between consecutive names, such as `pi x` or `pi*x`.
Scientific notation takes precedence in numbers such as `2e3`.

Supported functions take one parenthesized argument. The functions are
`sin`, `cos`, `tan`, `sqrt`, `abs`, `log` (base 10), `ln` (natural
logarithm), and `exp`. Trigonometric arguments are in radians. Syntax errors
give an English message with a one-based line and column and expose a
zero-based UTF-16 offset as `error.position`. Values outside the supported
real domain or finite floating-point range evaluate to `NaN`.

## Module and CLI

```js
import {
  analyze, captionAt, createSonifier, describe, parseExpression, speakCaption
} from './index.js';

const report = describe('x^2-2', { with: 'x' });
const evaluate = parseExpression('2x + 1');
const y = evaluate(3);

const graph = analyze('x^2-2', { with: 'x' });
const sonifier = createSonifier(graph);
const readAt = x => speakCaption(captionAt(graph, x));
```

In a browser click or key handler, call `await sonifier.playAt(x)` to play
a point briefly or `await sonifier.sweep({ duration: 6000, onCursor })`
to explore from left to right. `onCursor(state)` receives the cursor state
and its caption as playback progresses. `playAt` returns the same state
and an `audioAvailable` flag. Use `sonifier.stop()` to interrupt playback
and `await sonifier.close()` when discarding the instance. For haptics,
pass `{ probeY }` to `playAt` as its second argument or in the sweep options
to measure vertical distance to the curve from that y value. The default
probe y is 0. Pulses become shorter with distance and each cue has a fixed
pattern. Use `createSonifier(graph, { haptics: false })` to disable vibration.

```sh
node cli.js "x^2-2" --with "x"
node cli.js "sin(x)" --xmin=-2 --xmax=8 --samples 8193
node cli.js -- "-x^2"
```

The CLI writes the same JSON as `describe` to standard output. Errors go
to standard error with a nonzero exit code. The CLI was tested with
Node.js v26.13.0. Use `--flag=value` with a negative flag value.

### Report shape

`describe(expr, { with, xmin, xmax, samples, xTolerance, yTolerance })`
returns a JSON-serializable object. The optional `with` value is a second
expression. The defaults are `xmin = -5`, `xmax = 5`, and `samples = 4097`
including the endpoints. The sample count range is 3 to 100001 and the grid
requires distinct floating-point x values. The default x tolerance is
approximately one trillionth of the x span. The default absolute y tolerance
for near-zero tests is `1e-9`. Both tolerances must be finite and positive.

| Key | Shape |
| --- | --- |
| `range` | `{ xmin, xmax }` |
| `sampling` | `{ samples, xStep, xTolerance, yTolerance }` |
| `roots` | Array of `{ x, y, xError, yError }` for isolated zeros of the first expression |
| `zeroIntervals` | Array of `{ start, end }` for stretches sampled at zero |
| `extrema` | Array of `{ type, x, y, xError, yError }`, where type is `maximum` or `minimum` |
| `monotonicIntervals` | Array of `{ type, start, end }`, where type is `increasing`, `decreasing`, or `constant` |
| `undefinedRegions` | Array of `{ start, end }` for observed undefined stretches or points |
| `discontinuities` | Array of `{ type, x, xError }`, where type is `pole`, `hole` for an isolated undefined band, or `suspected` for an unresolved change |
| `intersections` | Array of `{ x, y, xError, yError }` for isolated intersections, using the first expression for y |
| `coincidentIntervals` | Array of `{ start, end }` for stretches sampled at equal values |

Every interval endpoint has shape `{ x, xError }`. Each error is an
estimated half-width in the units of its coordinate. Interval endpoints
describe transitions to the available precision. Whether the boundary
point itself is defined can be checked with `parseExpression(expr)`.
Domain and monotonicity data describe the first curve. Both curves
contribute to intersections and coincidence. Empty results are arrays.

## Tests

Run the built-in Node.js tests from the project directory.

```sh
node --test
```

The tests compare analytic answers to numerical estimates and exercise the
CLI, captions, and browser adapters in Node. Browser API scheduling tests
use test doubles. If a restricted environment reports only the test files,
run `node --test --test-isolation=none` on a Node.js release that supports
the flag to see the individual cases.

## Accuracy and limits

- The algorithm uses a uniform grid, sign-change bisection for crossings,
  and changes in finite-difference slope for interior extrema. A likely
  crossing must approach zero as the bracket closes. Rapid growth or
  unresolved opposite signs can indicate a discontinuity.
- To catch a root of even multiplicity, the algorithm refines a bracket
  around a local extremum and checks the residual against both the y
  tolerance and the estimated local numerical error. Probing each side of
  the refined extremum can also reveal two nearby crossings.
- Error widths come from refined brackets, local y variation, and
  floating-point resolution. These are numerical estimates. Fast
  oscillations, multiple features within one grid cell, tiny gaps,
  nearly coincident curves, and removable holes missed by the probes can
  produce missing or ambiguous results. Narrowing the range or increasing
  `samples` may resolve more features.
- Pole recognition is heuristic. A very steep finite change can look
  like a discontinuity. A pole located between probes can appear solely in
  `discontinuities`, since `undefinedRegions` records observed invalid
  evaluations. A `hole` label leaves the existence of a removable limit unresolved.
- Finite-precision plateaus can widen extremum uncertainty, merge
  nearby features, or look constant. Extrema are isolated interior turns.
  Features at interval ends can be harder to detect, and domain-boundary
  inclusivity can depend on rounding.
- The grammar covers the single real variable and operations listed above.
  Unsupported inputs include equations with `=`, piecewise functions,
  inequalities, multiple variables, complex-valued expressions, function
  definitions, symbolic differentiation, and implicit products within a
  concatenated name such as `pix`.

SonicGraph Core is released under the MIT License. See [LICENSE](LICENSE).
