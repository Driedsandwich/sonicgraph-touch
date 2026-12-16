import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyze, captionAt, createSonifier, cursorState, soundParameters, speakCaption, vibratePulse
} from '../index.js';

function setGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name);
  Object.defineProperty(globalThis, name, { configurable: true, value });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous);
    else delete globalThis[name];
  });
}

test('captions describe crossing, touching, intersecting and undefined points', () => {
  assert.equal(captionAt(analyze('x^2-2'), Math.SQRT2),
    'Rising, crossing the x-axis at x = 1.41.');
  assert.equal(captionAt(analyze('(x-1)^2'), 1), 'Touching the x-axis at x = 1.');
  assert.match(captionAt(analyze('x^2-2', { with: 'x' }), 2), /intersecting the second curve/);
  assert.equal(captionAt(analyze('log(x)'), -2), 'Undefined at x = -2.');
  assert.equal(captionAt(analyze('x^2-2'), 0), 'Local minimum at x = 0, y = -2.');
});

test('pitch is exponential in y, pan spans both sides, and timbre follows slope', () => {
  const range = { xmin: -4, xmax: 4 };
  const yRange = { min: -2, max: 2 };
  const low = soundParameters({ x: -4, y: -2, slope: 'falling' }, range, yRange);
  const center = soundParameters({ x: 0, y: 0, slope: 'level' }, range, yRange);
  const high = soundParameters({ x: 4, y: 2, slope: 'rising' }, range, yRange);
  assert.deepEqual([low.frequency, center.frequency, high.frequency], [220, 440, 880]);
  assert.deepEqual([low.pan, center.pan, high.pan], [-1, 0, 1]);
  assert.deepEqual(center.harmonics, [0, 0]);
  assert.notDeepEqual(low.harmonics, high.harmonics);
  assert.equal(soundParameters({ x: 0, y: null }, range, yRange).frequency, null);
});

test('browserless sweep visits xmin and xmax in order and can be stopped', async t => {
  setGlobal(t, 'AudioContext', undefined);
  setGlobal(t, 'webkitAudioContext', undefined);
  const graph = analyze('x');
  const sonifier = createSonifier(graph);
  t.after(() => sonifier.close());
  const positions = [];
  const result = await sonifier.sweep({ duration: 12, onCursor: state => positions.push(state.x) });
  assert.deepEqual(result, { completed: true, audioAvailable: false });
  assert.equal(positions[0], -5);
  assert.equal(positions.at(-1), 5);
  assert.ok(positions.every((x, i) => i === 0 || x >= positions[i - 1]));
  const pending = sonifier.sweep({ duration: 1000, onCursor: () => sonifier.stop() });
  assert.equal((await pending).completed, false);
  assert.equal((await sonifier.playAt(20)).state.x, 5);
});

test('haptics tolerate unavailable and rejected device access', t => {
  setGlobal(t, 'navigator', {});
  assert.equal(vibratePulse(12), false);
  globalThis.navigator.vibrate = () => { throw new Error('blocked'); };
  assert.equal(vibratePulse(12), false);
  const calls = [];
  globalThis.navigator.vibrate = pattern => Boolean(calls.push(pattern));
  assert.equal(vibratePulse([12, 20, 12]), true);
  assert.deepEqual(calls, [[12, 20, 12]]);
});

test('cursor haptics use probe distance and a separate root pattern', async t => {
  const calls = [];
  setGlobal(t, 'navigator', { vibrate: pattern => Boolean(calls.push(pattern)) });
  setGlobal(t, 'AudioContext', undefined);
  setGlobal(t, 'webkitAudioContext', undefined);
  const sonifier = createSonifier(analyze('x'));
  t.after(() => sonifier.close());
  await sonifier.playAt(3, { probeY: 0 });
  assert.deepEqual(calls, []);
  await sonifier.playAt(3, { probeY: 3 });
  await sonifier.playAt(0);
  assert.deepEqual(calls, [26, [18, 22, 18]]);
});

test('speech synthesis receives the English caption when available', t => {
  setGlobal(t, 'speechSynthesis', undefined);
  assert.equal(speakCaption('Rising.'), false);
  const spoken = [];
  Object.defineProperty(globalThis, 'speechSynthesis', {
    configurable: true,
    value: { cancel() {}, speak: item => spoken.push(item) }
  });
  setGlobal(t, 'SpeechSynthesisUtterance', class {
    constructor(text) { this.text = text; }
  });
  assert.equal(speakCaption('Rising.'), true);
  assert.deepEqual(spoken.map(item => [item.text, item.lang]), [['Rising.', 'en']]);
});

test('the Web Audio adapter schedules a root chime once on approach', async t => {
  const oscillators = [];
  const pans = [];
  const parameter = () => ({
    setTargetAtTime(value) { this.target = value; },
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {}
  });
  const node = properties => ({
    ...properties,
    connect(other) { return other; }
  });
  class FakeAudioContext {
    state = 'suspended';
    destination = {};
    currentTime = 0;
    async resume() { this.state = 'running'; }
    async close() { this.state = 'closed'; }
    createGain() { return node({ gain: parameter() }); }
    createStereoPanner() {
      const pan = parameter();
      pans.push(pan);
      return node({ pan });
    }
    createOscillator() {
      const oscillator = node({ frequency: parameter(), start() {}, stop() {} });
      oscillators.push(oscillator);
      return oscillator;
    }
  }
  setGlobal(t, 'AudioContext', FakeAudioContext);
  const graph = analyze('x');
  const sonifier = createSonifier(graph, { haptics: false });
  t.after(() => sonifier.close());
  assert.equal((await sonifier.playAt(0)).audioAvailable, true);
  assert.deepEqual(oscillators.slice(3).map(node => node.frequency.value), [660, 880]);
  assert.equal(oscillators[0].frequency.target, 440);
  assert.equal(pans[0].target, 0);
  await sonifier.playAt(0);
  assert.equal(oscillators.length, 5);
  assert.equal(cursorState(graph, -0.5).slope, 'rising');
});
