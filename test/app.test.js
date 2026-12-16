import test from 'node:test';
import assert from 'node:assert/strict';
import {
  challengeTarget, describeInEnglish, pointerToX, readURLState, scoreMark, writeURLState
} from '../app.js';
import { analyze, createSonifier, describe } from '../index.js';
import { crossedEvents, cueEvents } from '../cursor.js';

test('URL defaults and invalid flags use curve 1 in standard contrast', () => {
  assert.deepEqual(readURLState(''), { f: 'x^2-2', g: 'x', active: 1, contrast: false });
  assert.deepEqual(readURLState('?f=&g=&curve=2&contrast=1'), { f: '', g: '', active: 1, contrast: true });
  assert.equal(readURLState('?curve=9&contrast=true').contrast, false);
  assert.equal(readURLState('?curve=9&contrast=true').active, 1);
});

test('URL state round-trips literal operators and keeps the project path and other URL data', () => {
  const state = { f: 'x^2+2/3', g: 'sin(π−x) & x', active: 2, contrast: true };
  const url = writeURLState('https://example.test/project/?ref=class#graph', state);
  assert.equal(url.pathname, '/project/');
  assert.equal(url.searchParams.get('ref'), 'class');
  assert.equal(url.hash, '#graph');
  assert.deepEqual(readURLState(url.search), state);
  assert.match(url.search, /%2B/);
});

test('pointer x maps through the plot bounds and clamps outside coordinates', () => {
  const bounds = { left: 40, width: 320 };
  const domain = { xmin: -5, xmax: 5 };
  assert.equal(pointerToX(200, bounds, domain), 0);
  assert.equal(pointerToX(280, bounds, domain), 2.5);
  assert.equal(pointerToX(10, bounds, domain), -5);
  assert.equal(pointerToX(400, bounds, domain), 5);
  assert.equal(pointerToX(200, { left: 40, width: 0 }, domain), -5);
});

test('challenge chooses the local extremum nearest the starting cursor', () => {
  const report = describe('x^3-3x');
  const left = challengeTarget(report, -4);
  const right = challengeTarget(report, 4);
  assert.equal(left.name, 'vertex');
  assert.equal(left.point.type, 'maximum');
  assert.ok(Math.abs(left.point.x + 1) < 1e-6);
  assert.equal(right.point.type, 'minimum');
  assert.ok(Math.abs(right.point.x - 1) < 1e-6);
});

test('challenge falls back to the first root or has no target', () => {
  const roots = describe('(x+1)*(x-2)').roots;
  assert.equal(roots.length, 2);
  assert.equal(challengeTarget({ extrema: [], roots }, 5).point, roots[0]);
  assert.deepEqual(challengeTarget(describe('x'), 5), { name: 'root', point: describe('x').roots[0] });
  assert.equal(challengeTarget(describe('1/x'), 0), null);
});

test('challenge rating and score depend on distance in either direction', () => {
  const range = { xmin: -5, xmax: 5 };
  assert.deepEqual(scoreMark(-0.1, 0, range), { distance: 0.1, score: 98, rating: 'excellent' });
  assert.deepEqual(scoreMark(0.5, 0, range), { distance: 0.5, score: 90, rating: 'close' });
  assert.deepEqual(scoreMark(-5, 5, range), { distance: 10, score: 0, rating: 'keep practicing' });
});

test('spoken descriptions summarize features and intervals for the requested curve', () => {
  const text = describeInEnglish(describe('x^2-2', { with: 'x' }), 2);
  assert.match(text, /Curve 2, from x equals -5 to 5/);
  assert.match(text, /Roots at x equals -1.41 and x equals 1.41/);
  assert.match(text, /Local minimum at x equals 0, y equals -2/);
  assert.match(text, /Intersections with curve 1/);
  assert.match(text, /Increasing from x equals 0 to x equals 5/);
  assert.match(text, /Decreasing from x equals -5 to x equals 0/);
  assert.match(describeInEnglish(describe('sqrt(x)'), 1), /Undefined/);
  assert.match(describeInEnglish(describe('0', { with: '0' }), 1), /The curves coincide/);
});

test('crossed cues are detected in both directions and exclude the starting point', () => {
  const events = cueEvents(describe('x^2-2'));
  assert.deepEqual(crossedEvents(events, -1, 0).map(event => event.kind), ['minimum']);
  assert.deepEqual(crossedEvents(events, 1, 0).map(event => event.kind), ['minimum']);
  assert.deepEqual(crossedEvents(events, 0, 1), []);
  assert.deepEqual(crossedEvents(events, 0, undefined), []);
});

test('touch movement vibrates at a crossed cue with audio disabled', async t => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const pulses = [];
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { vibrate: pattern => { pulses.push(pattern); return true; } }
  });
  t.after(() => {
    if (descriptor) Object.defineProperty(globalThis, 'navigator', descriptor);
    else Reflect.deleteProperty(globalThis, 'navigator');
  });

  const voice = createSonifier(analyze('x'), { audioOutput: null, haptics: false });
  t.after(() => voice.close());
  const result = await voice.playAt(-2, { previousX: 2, probeY: null, haptics: true });
  assert.equal(result.audioAvailable, false);
  assert.deepEqual(pulses, [[18, 22, 18]]);
});

test('borrowed audio routes both tones and cue chimes through the master without closing it', async () => {
  const connections = [];
  const oscillators = [];
  const param = () => ({
    setTargetAtTime() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}
  });
  const node = properties => ({
    ...properties,
    connect(target) { connections.push([this, target]); return target; },
    disconnect() { this.disconnected = true; }
  });
  const context = {
    state: 'suspended', currentTime: 0,
    createGain: () => node({ gain: param() }),
    createOscillator() {
      const osc = node({ frequency: param(), start() {}, stop() { this.stopped = true; } });
      oscillators.push(osc);
      return osc;
    },
    async resume() { assert.fail('the app owns context resuming'); },
    async close() { assert.fail('the app owns context closing'); }
  };
  const master = node({ context, gain: param() });
  const voice = createSonifier(analyze('x'), { audioOutput: master, haptics: false });
  assert.equal((await voice.playAt(-1)).audioAvailable, false);
  assert.equal(oscillators.length, 0);
  context.state = 'running';
  assert.equal((await voice.playAt(0)).audioAvailable, true);
  assert.equal(connections.filter(([, target]) => target === master).length, 3);
  assert.equal(oscillators.length, 5);
  await voice.close();
  assert.ok(oscillators.every(oscillator => oscillator.stopped));
  assert.equal(master.disconnected, undefined);
});
