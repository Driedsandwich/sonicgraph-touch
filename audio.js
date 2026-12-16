import { crossedEvents, cueDistance, cueEvents, cursorState, speakCaption } from './cursor.js';

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const cuePatterns = {
  root: [660, 880],
  minimum: [587, 440, 587],
  maximum: [784, 988, 784],
  intersection: [523, 784, 1047]
};
const pulsePatterns = {
  root: [18, 22, 18],
  minimum: [30],
  maximum: [12, 18, 30],
  intersection: [12, 16, 12, 16, 12]
};

/** Use inner quantiles so a few samples near a pole do not dominate the scale. */
export function valueRange(samples) {
  const values = samples.map(point => point.y).filter(Number.isFinite).sort((a, b) => a - b);
  if (!values.length) return { min: -1, max: 1 };
  const last = values.length - 1;
  return { min: values[Math.floor(last * 0.05)], max: values[Math.ceil(last * 0.95)] };
}

export function valueFraction(value, { min, max }) {
  if (min === max) return value < min ? 0 : value > max ? 1 : 0.5;
  const within = clamp(value, min, max);
  const span = max - min;
  if (Number.isFinite(span)) return (within - min) / span;
  return (within / 2 - min / 2) / (max / 2 - min / 2);
}

export function soundParameters(state, { xmin, xmax }, yRange) {
  const pan = 2 * ((state.x - xmin) / (xmax - xmin)) - 1;
  const frequency = state.y === null ? null : 220 * 4 ** valueFraction(state.y, yRange);
  const harmonics = state.slope === 'rising' ? [0.24, 0.035]
    : state.slope === 'falling' ? [0.025, 0.24] : [0, 0];
  return { frequency, pan, harmonics };
}

/** Request a pulse when supported. Unsupported devices are a silent no-op. */
export function vibratePulse(pattern) {
  try {
    const device = globalThis.navigator;
    return typeof device?.vibrate === 'function' && Boolean(device.vibrate(pattern));
  } catch {
    return false;
  }
}

function linePulse(y, probeY, { min, max }) {
  if (!Number.isFinite(y) || !Number.isFinite(probeY)) return 0;
  const scale = max > min ? max - min : Math.max(1, Math.abs(max));
  const distance = Number.isFinite(scale)
    ? Math.abs(y - probeY) / scale : Math.abs(y / 2 - probeY / 2) / (max / 2 - min / 2);
  return distance <= 0.06 ? Math.round(8 + 18 * (1 - distance / 0.06)) : 0;
}

/**
 * Create an audio cursor. Call playAt or sweep from a user gesture to enable audio.
 * An optional audioOutput node borrows its context and leaves unlocking to its owner.
 * A null audioOutput enables cursor cues and haptics without creating an audio context.
 */
export function createSonifier(analysis, {
  haptics = true, cueRadius = cueDistance(analysis.report), audioOutput
} = {}) {
  const { report } = analysis;
  const range = report.range;
  const yRange = valueRange(analysis.samples);
  const events = cueEvents(report);
  let context = audioOutput?.context;
  let voice;
  let gain;
  let panner;
  let generation = 0;
  let muteTimer;
  let sweepTimer;
  let finishSweep;
  let lastPulse = -Infinity;
  let cueEnd = 0;
  let activeKeys = new Set();
  const activeChimes = new Set();

  async function unlock() {
    try {
      if (audioOutput === undefined) {
        const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
        if (!AudioContext) return false;
        context ??= new AudioContext();
        if (context.state !== 'running') await context.resume();
      }
      if (!context) return false;
      if (context.state !== 'running') return false;
      if (voice) return true;

      gain = context.createGain();
      gain.gain.value = 0;
      const destination = audioOutput ?? context.destination;
      panner = context.createStereoPanner?.();
      if (panner) {
        panner.connect(destination);
        gain.connect(panner);
      } else {
        gain.connect(destination);
      }
      voice = [1, 2, 3].map(harmonic => {
        const oscillator = context.createOscillator();
        const level = context.createGain();
        level.gain.value = harmonic === 1 ? 1 : 0;
        oscillator.frequency.value = 220 * harmonic;
        oscillator.connect(level).connect(gain);
        oscillator.start();
        return { oscillator, level, harmonic };
      });
      return true;
    } catch {
      return false;
    }
  }

  function quiet() {
    if (gain) gain.gain.setTargetAtTime(0, context.currentTime, 0.014);
  }

  function chime(kind) {
    let time = Math.max(context.currentTime, cueEnd);
    // Skip a backlog after slow ticks or a region crowded with features.
    if (time - context.currentTime > 0.45) return;
    for (const frequency of cuePatterns[kind]) {
      const oscillator = context.createOscillator();
      const envelope = context.createGain();
      oscillator.frequency.value = frequency;
      envelope.gain.setValueAtTime(0, time);
      envelope.gain.linearRampToValueAtTime(0.12, time + 0.008);
      envelope.gain.exponentialRampToValueAtTime(0.001, time + 0.078);
      oscillator.connect(envelope).connect(panner ?? audioOutput ?? context.destination);
      oscillator.onended = () => activeChimes.delete(oscillator);
      activeChimes.add(oscillator);
      oscillator.start(time);
      oscillator.stop(time + 0.09);
      time += 0.09;
    }
    cueEnd = time + 0.025;
  }

  function emit(state, audioAvailable, probeY, previousX, allowHaptics = haptics) {
    const key = event => `${event.kind}:${event.point.x}`;
    const crossed = previousX === undefined ? [] : crossedEvents(events, previousX, state.x);
    const candidates = [...state.nearby, ...crossed];
    const nextKeys = new Set();
    let pulse = 0;
    const now = performance.now();
    if (audioAvailable) {
      const { frequency, pan, harmonics } = soundParameters(state, range, yRange);
      const time = context.currentTime;
      panner?.pan.setTargetAtTime(pan, time, 0.018);
      gain.gain.setTargetAtTime(frequency === null ? 0 : 0.105, time, 0.015);
      if (frequency !== null) {
        for (const { oscillator, level, harmonic } of voice) {
          oscillator.frequency.setTargetAtTime(frequency * harmonic, time, 0.025);
          if (harmonic > 1) level.gain.setTargetAtTime(harmonics[harmonic - 2], time, 0.02);
        }
      }
    }
    for (const event of candidates) {
      const id = key(event);
      if (!activeKeys.has(id) && !nextKeys.has(id)) {
        if (audioAvailable) chime(event.kind);
        pulse ||= pulsePatterns[event.kind];
      }
      nextKeys.add(id);
    }
    activeKeys = nextKeys;
    if (!allowHaptics) return;
    if (!pulse && !state.nearby.length && now - lastPulse >= 140) {
      pulse = linePulse(state.y, probeY, yRange);
    }
    if (pulse && vibratePulse(pulse)) lastPulse = now;
  }

  function stop() {
    generation++;
    clearTimeout(muteTimer);
    clearTimeout(sweepTimer);
    quiet();
    for (const oscillator of activeChimes) oscillator.stop();
    activeChimes.clear();
    cueEnd = 0;
    activeKeys = new Set();
    if (finishSweep) {
      finishSweep({ completed: false, audioAvailable: Boolean(voice && context.state === 'running') });
      finishSweep = null;
    }
  }

  async function playAt(x, { probeY = 0, speak = false, previousX, haptics: allowHaptics } = {}) {
    const state = cursorState(analysis, x, cueRadius, events);
    if (finishSweep) stop();
    const current = ++generation;
    const audioAvailable = await unlock();
    if (current !== generation) return { state, audioAvailable };
    clearTimeout(muteTimer);
    emit(state, audioAvailable, probeY, previousX, allowHaptics);
    muteTimer = setTimeout(quiet, 175);
    if (speak) speakCaption(state.caption);
    return { state, audioAvailable };
  }

  function sweep({ duration = 6000, probeY = 0, onCursor = () => {} } = {}) {
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new RangeError('Sweep duration must be a positive finite number');
    }
    stop();
    const current = generation;
    return new Promise((resolve, reject) => {
      finishSweep = resolve;
      unlock().then(audioAvailable => {
        if (current !== generation) return;
        const start = performance.now();
        let previousX;
        const tick = () => {
          try {
            const progress = previousX === undefined ? 0
              : clamp((performance.now() - start) / duration, 0, 1);
            const x = progress === 1 ? range.xmax : range.xmin + progress * (range.xmax - range.xmin);
            const state = cursorState(analysis, x, cueRadius, events);
            emit(state, audioAvailable, probeY, previousX);
            previousX = x;
            onCursor(state);
            if (current !== generation) return;
            if (progress < 1) {
              sweepTimer = setTimeout(tick, Math.min(duration, 32));
            } else {
              muteTimer = setTimeout(quiet, 100);
              finishSweep = null;
              resolve({ completed: true, audioAvailable });
            }
          } catch (error) {
            reject(error);
            if (current === generation) stop();
          }
        };
        tick();
      });
    });
  }

  async function close() {
    stop();
    if (audioOutput) {
      for (const { oscillator } of voice ?? []) oscillator.stop();
      gain?.disconnect();
      panner?.disconnect();
      voice = null;
      gain = null;
      panner = null;
    } else if (context && context.state !== 'closed') {
      await context.close();
    }
  }

  if (!Number.isFinite(cueRadius) || cueRadius < 0) {
    throw new RangeError('Cue radius must be finite and nonnegative');
  }
  return { playAt, sweep, stop, close };
}
