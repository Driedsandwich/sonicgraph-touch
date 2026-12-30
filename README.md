# SonicGraph Touch

SonicGraph Touch is a student STEM hackathon project for exploring equations
by sound, touch, and large captions. A teacher can enter one or two equations
and share a link. Blind and low-vision students can follow each graph with
the keyboard or trace it with a mouse or finger.

## Open the app

Open the [live app](https://driedsandwich.github.io/sonicgraph-touch/). To run it
on your own computer, use this command from the project directory.

```sh
python3 -m http.server
```

Open http://localhost:8000/. The app uses local static files. Publish this
directory to GitHub Pages to use it at a project sub-path without a build step
or external dependencies. Open `demo.html` for the original core demo.

## Explore by ear

1. Enter the right-hand side of an equation in **Curve 1**, such as `x^2-2`.
   Enter a second expression to hear both curves separately and hear where they
   intersect. Leave **Curve 2** blank for one graph, or choose an example from **Try**.
2. Click or press a key to enable sound. Set **Volume** and the **Speed** of a
   sweep (3 to 12 seconds). Use **Play** to start at the left edge and **Pause**
   to hold your place. Press **Play** again to resume.
3. Tab until the interactive equation graph has focus. Listen with your eyes
   closed as you move along the active curve. Turn on **Trace** to drag across
   the graph with a mouse or touch. Horizontal position sets x.
4. Select the challenge to hide the curves and search by ear for 30 seconds.
   With several local extrema, the challenge uses the one closest to the
   cursor when you start. If there are none, it uses the first detected root.
   Press **Enter** on the graph or tap **Mark**. The app reveals your mark and
   the target, reads the distance and score, and remembers the best distance
   in this browser when storage is available. It reveals the target if time
   runs out. The score drops linearly from 100 at the target to 0 at half the
   graph's x span.

| Key with the graph focused | Action |
| --- | --- |
| Left / Right | Move 0.05 x units along the active curve |
| Shift + Left / Right | Move 0.5 x units |
| Home / End | Jump to the left / right endpoint |
| Up / Down | Switch between curve 1 and curve 2 when both are present |
| Space | Play / pause the sweep |
| R | Read the caption aloud |
| D | Speak a description of the active curve, including its features and intervals |
| Enter / Escape | Mark a position / cancel during a challenge |

Turn on **High contrast** for a black background with yellow and cyan curves.
The visible caption is also a polite live region. When reduced motion is
enabled, the sweep still plays and updates captions while the dot waits at
its previous position until playback pauses or ends.

## Share a graph

Copy the browser URL after editing or switching curves. The query parameters
are `f` (curve 1), `g` (curve 2, empty for a single curve), `curve` (active curve,
`1` or `2`), and `contrast` (`1` for high contrast, `0` for standard).
The defaults are `x^2-2`, `x`, curve `1`, and standard contrast.

## Sound and browser support

The graph tone maps y to an exponential pitch from 220 to 880 Hz and pans
from left to right as x increases. Rising and falling stretches use different
overtones. Each curve uses the 5th and 95th percentiles of its sampled y values
as pitch endpoints and clamps pitch beyond them. The graph tone falls silent at
undefined points. Distinct chimes mark the following features.

| Feature | Notes in Hz, in order |
| --- | --- |
| Root | 660, 880 |
| Local minimum | 587, 440, 587 |
| Local maximum | 784, 988, 784 |
| Intersection | 523, 784, 1047 |

The app uses Canvas, Web Audio, and speech synthesis in modern browsers.
Sound starts after a user gesture. Spoken captions and descriptions use an
installed local English voice when available. Touch tracing can vibrate at cue
points on Chrome for Android, the documented vibration target. The app checks
device support before requesting a pulse. Audio playback, speech output, and
physical vibration depend on the browser and device.

## How graph features are computed

The app samples 4,097 evenly spaced x values from −5 to 5. It refines roots
where sampled values change sign and looks for turns where successive slopes
change direction. Intersections use the difference between the expressions.
The signs of successive slopes define increasing and decreasing intervals.
Sampling can miss rapid oscillations, narrow features, and some gaps or holes.
The [accuracy notes](#accuracy-and-limits) explain the numerical error estimates.

## For AI agents

On the app page, both methods return the same JSON-compatible numerical report
as the CLI for the same expression and options. The calls are independent of the
current view.

```js
window.SonicGraph.describe('x^2-2', { with: 'x' })
window.SonicGraph.analyze('x^2-2', { with: 'x' })
window.SonicGraph.version
```

```sh
node cli.js "x^2-2" --with "x"
```

See [the report shape](#report-shape) for fields and [llms.txt](llms.txt) for a
plain-text overview.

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
node --test test/*.test.js
```

The tests compare analytic answers to numerical estimates and exercise the
CLI, captions, and browser adapters in Node. Browser API scheduling tests
use test doubles. If a restricted environment reports only the test files,
run `node --test --test-isolation=none test/*.test.js` on a Node.js release that supports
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

## Acknowledgments

Built with AI-assisted development tools (Claude Code with Claude Opus 5.5,
and OpenAI Codex with GPT-6.2 Sol). Idea exploration used Claude, OpenAI Codex,
Google Gemini and xAI Grok.

SonicGraph Touch is released under the MIT License. See [LICENSE](LICENSE).
