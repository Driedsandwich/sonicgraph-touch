import { analyze, createSonifier, cursorState, describe, parseExpression, valueRange } from './index.js';
import { crossedEvents, cueDistance, cueEvents, formatNumber } from './cursor.js';

const presets = [
  ['x^2-2', 'x'], ['sin(x)', 'cos(x)'], ['x^3-3x', ''],
  ['1/x', ''], ['sqrt(x)', ''], ['abs(x)-1', '']
];

export function readURLState(search) {
  const params = new URLSearchParams(search);
  const f = params.get('f') ?? presets[0][0];
  const g = params.get('g') ?? presets[0][1];
  return { f, g, active: params.get('curve') === '2' && g.trim() ? 2 : 1,
    contrast: params.get('contrast') === '1' };
}

export function writeURLState(href, { f, g, active, contrast }) {
  const url = new URL(href);
  url.searchParams.set('f', f);
  url.searchParams.set('g', g);
  url.searchParams.set('curve', String(active));
  url.searchParams.set('contrast', contrast ? '1' : '0');
  return url;
}

export function pointerToX(clientX, { left, width }, { xmin, xmax }) {
  if (width <= 0) return xmin;
  const fraction = Math.max(0, Math.min(1, (clientX - left) / width));
  return xmin + fraction * (xmax - xmin);
}

export function challengeTarget({ extrema, roots }, startX) {
  if (extrema.length) {
    const nearest = extrema.reduce((best, point) =>
      Math.abs(point.x - startX) < Math.abs(best.x - startX) ? point : best);
    return { name: 'vertex', point: nearest };
  }
  return roots.length ? { name: 'root', point: roots[0] } : null;
}

export function scoreMark(markX, targetX, { xmin, xmax }) {
  const distance = Math.abs(markX - targetX);
  const fraction = distance / (xmax - xmin);
  const score = Math.round(100 * Math.max(0, 1 - 2 * fraction));
  const rating = fraction <= 0.015 ? 'excellent' : fraction <= 0.05 ? 'close' : 'keep practicing';
  return { distance, score, rating };
}

export function describeInEnglish(report, curve) {
  const list = new Intl.ListFormat('en-US');
  const position = ({ x, y }) => `x equals ${formatNumber(x)}, y equals ${formatNumber(y)}`;
  const intervals = points => list.format(points.map(({ start, end }) =>
    `from x equals ${formatNumber(start.x)} to x equals ${formatNumber(end.x)}`));
  const parts = [
    `Curve ${curve}, from x equals ${formatNumber(report.range.xmin)} to ${formatNumber(report.range.xmax)}.`,
    report.roots.length
      ? `Roots at ${list.format(report.roots.map(point => `x equals ${formatNumber(point.x)}`))}.`
      : 'No isolated roots found.',
    report.extrema.length
      ? `Turning points. ${list.format(report.extrema.map(point => `Local ${point.type} at ${position(point)}`))}.`
      : 'No local extrema found.',
    report.intersections.length
      ? `Intersections with curve ${curve === 1 ? 2 : 1} at ${list.format(report.intersections.map(position))}.`
      : 'No isolated intersections found.'
  ];
  if (report.zeroIntervals.length) parts.push(`On the x axis ${intervals(report.zeroIntervals)}.`);
  if (report.coincidentIntervals.length) parts.push(`The curves coincide ${intervals(report.coincidentIntervals)}.`);
  for (const [type, label] of [['increasing', 'Increasing'], ['decreasing', 'Decreasing'], ['constant', 'Level']]) {
    const runs = report.monotonicIntervals.filter(interval => interval.type === type);
    if (runs.length) parts.push(`${label} ${intervals(runs)}.`);
    else if (type !== 'constant') parts.push(`No ${type} intervals found.`);
  }
  if (report.undefinedRegions.length) parts.push(`Undefined ${intervals(report.undefinedRegions)}.`);
  return parts.join(' ');
}

function startApp() {
  const byId = id => document.getElementById(id);
  const equations = byId('equations');
  const first = byId('f');
  const second = byId('g');
  const preset = byId('preset');
  const errors = byId('equation-errors');
  const graph = byId('graph');
  const canvas = byId('plot');
  const caption = byId('caption');
  const play = byId('play');
  const trace = byId('trace');
  const volume = byId('volume');
  const speed = byId('speed');
  const contrast = byId('contrast');
  const challengeButton = byId('challenge');
  const challengeLabel = byId('challenge-label');
  const mark = byId('mark');
  const countdown = byId('countdown');
  const best = byId('best');
  const soundHint = byId('sound-hint');
  const speechStatus = byId('speech-status');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const bestKey = 'sonicgraph-touch.best-distance';
  const initial = readURLState(location.search);

  let curves = [];
  let committed;
  let active = 1;
  let current;
  let sonifier;
  let audioContext;
  let masterGain;
  let resumeSound;
  let soundEpoch = 0;
  let traceOn = false;
  let pointer;
  let heldTone;
  let editTimer;
  let captionTime = -Infinity;
  let frame;
  let paused = false;
  let challenge;
  let challengeTimer;
  let result;
  let bestDistance = Infinity;

  try {
    const saved = localStorage.getItem(bestKey);
    if (saved !== null && Number.isFinite(Number(saved)) && Number(saved) >= 0) bestDistance = Number(saved);
  } catch {
    // The graph remains usable when storage is restricted.
  }

  first.value = initial.f;
  second.value = initial.g;

  function setCaption(message) {
    if (caption.textContent !== message) caption.textContent = message;
    captionTime = performance.now();
  }

  function speak(message) {
    speechStatus.textContent = '';
    try {
      const engine = window.speechSynthesis;
      const voice = engine?.getVoices().find(item => item.localService && /^en(?:[-_]|$)/i.test(item.lang));
      if (voice) {
        const utterance = new SpeechSynthesisUtterance(message);
        utterance.voice = voice;
        utterance.lang = voice.lang;
        utterance.addEventListener('error', event => {
          if (event.error !== 'interrupted' && event.error !== 'canceled') {
            speechStatus.textContent = `Speech was unavailable. ${message}`;
          }
        });
        engine.cancel();
        engine.speak(utterance);
        return;
      }
    } catch {
      // The same text can still be read by assistive technology.
    }
    speechStatus.textContent = `Local English speech is unavailable. ${message}`;
  }

  function syncURL() {
    const url = writeURLState(location.href, {
      f: first.value, g: second.value, active, contrast: contrast.getAttribute('aria-pressed') === 'true'
    });
    if (url.href !== location.href) history.replaceState(history.state, '', url);
  }

  function setContrast(enabled) {
    document.documentElement.dataset.contrast = enabled ? 'high' : 'standard';
    contrast.setAttribute('aria-pressed', String(enabled));
  }

  function updateBest() {
    best.hidden = !Number.isFinite(bestDistance);
    if (!best.hidden) best.textContent = `Best distance ${bestDistance.toFixed(2)} x units`;
  }

  function activeCurve() {
    return curves[active - 1];
  }

  function captionFor(state) {
    const text = state.caption.replace(/^(Rising|Falling|Level), /, '$1 — ');
    return active === 2 ? text.replace('the second curve', 'curve 1') : text;
  }

  function clearPointer() {
    if (!pointer) return;
    const { id } = pointer;
    pointer = undefined;
    clearInterval(heldTone);
    if (graph.hasPointerCapture(id)) graph.releasePointerCapture(id);
  }

  function stopTone() {
    soundEpoch++;
    sonifier?.stop();
  }

  function stopSweep() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    paused = false;
    play.textContent = 'Play';
    stopTone();
  }

  function disposeSonifier() {
    if (!sonifier) return;
    sonifier.close().catch(() => {});
    sonifier = undefined;
  }

  function unlockSound(event) {
    if (!event.isTrusted || resumeSound || audioContext?.state === 'running') return;
    try {
      if (!audioContext) {
        const AudioContext = window.AudioContext ?? window.webkitAudioContext;
        if (!AudioContext) throw new Error('Web Audio unavailable');
        audioContext = new AudioContext();
        masterGain = audioContext.createGain();
        masterGain.gain.value = Number(volume.value) / 100;
        masterGain.connect(audioContext.destination);
        disposeSonifier();
      }
      resumeSound = audioContext.resume().then(() => {
        if (audioContext.state === 'running') soundHint.hidden = true;
      }).catch(() => {
        soundHint.textContent = 'Sound is unavailable. Click or press a key to retry.';
      }).finally(() => {
        resumeSound = undefined;
      });
    } catch {
      soundHint.textContent = 'Sound is unavailable in this browser.';
    }
  }

  function soundAt(x, previousX, haptics = false) {
    sonifier ??= createSonifier(activeCurve().analysis, { haptics: false, audioOutput: masterGain ?? null });
    const voice = sonifier;
    const epoch = soundEpoch;
    const playTone = () => {
      if (voice !== sonifier || epoch !== soundEpoch) return;
      voice.playAt(x, { probeY: null, previousX, haptics }).catch(() => {
        soundHint.hidden = false;
        soundHint.textContent = 'Sound is unavailable. You can still explore using captions.';
      });
    };
    if (resumeSound) resumeSound.then(playTone);
    else playTone();
  }

  function moveTo(x, { previousX, playTone = false, haptics = false, immediate = true, paint = true } = {}) {
    const { analysis, radius, events } = activeCurve();
    current = cursorState(analysis, x, radius, events);
    if (playTone) {
      result = undefined;
      soundAt(current.x, previousX, haptics);
    }
    if (!challenge) {
      const crossed = previousX === undefined ? [] : crossedEvents(events, previousX, current.x);
      const cue = current.nearby[0] ?? crossed.reduce((nearest, event) =>
        !nearest || Math.abs(event.point.x - current.x) < Math.abs(nearest.point.x - current.x)
          ? event : nearest, null);
      const text = cue && current.y !== null
        ? captionFor(cursorState(analysis, cue.point.x, 0, [cue])) : captionFor(current);
      const newCue = cue && text !== caption.textContent;
      if (immediate || newCue || performance.now() - captionTime >= 550) setCaption(text);
    }
    if (paint) drawCursor();
  }

  function activateCurve(number, announce = false) {
    const next = number === 2 && curves.length === 2 ? 2 : 1;
    if (active !== next) {
      clearPointer();
      stopSweep();
      disposeSonifier();
    }
    active = next;
    byId('active-first').hidden = active !== 1;
    byId('active-second').hidden = active !== 2;
    moveTo(current?.x ?? 0, { playTone: announce });
    if (announce) setCaption(`Curve ${active}. ${captionFor(current)}`);
    syncURL();
  }

  function updateChallenge() {
    const target = challenge ?? challengeTarget(curves[0].analysis.report, current?.x ?? 0);
    challengeButton.disabled = !target;
    challengeLabel.textContent = challenge ? 'Cancel challenge'
      : target ? `Close your eyes. Find the ${target.name}.` : 'No vertex or root in range';
    byId('challenge-duration').hidden = Boolean(challenge) || !target;
    mark.hidden = !challenge;
    countdown.hidden = !challenge;
    play.disabled = Boolean(challenge);
  }

  function setTrace(enabled) {
    traceOn = enabled;
    if (!enabled) clearPointer();
    trace.setAttribute('aria-pressed', String(enabled));
    graph.dataset.trace = enabled ? 'on' : 'off';
  }

  function endChallenge(outcome) {
    if (!challenge) return;
    const target = challenge;
    const returnFocus = document.activeElement === mark;
    clearPointer();
    stopTone();
    clearInterval(challengeTimer);
    challenge = undefined;
    if (outcome === 'marked') {
      const { distance, score, rating } = scoreMark(current.x, target.point.x, curves[0].analysis.report.range);
      result = { target: target.point, marked: { x: current.x, y: current.y } };
      if (distance < bestDistance) {
        bestDistance = distance;
        try { localStorage.setItem(bestKey, String(distance)); } catch { /* Storage is optional. */ }
        updateBest();
      }
      setCaption(`You marked x = ${current.x.toFixed(2)}. The ${target.name} is at x = ${formatNumber(target.point.x)}. Distance ${distance.toFixed(2)} — ${rating}. Score ${score} out of 100.`);
    } else if (outcome === 'timeout') {
      result = { target: target.point };
      setCaption(`Time is up. The ${target.name} is at x = ${formatNumber(target.point.x)}.`);
    } else {
      setCaption('Challenge canceled.');
    }
    updateChallenge();
    drawPlot();
    if (returnFocus) graph.focus({ preventScroll: true });
    if (outcome === 'marked' || outcome === 'timeout') speak(caption.textContent);
  }

  function startChallenge() {
    const analysis = curves[0].analysis;
    const target = challengeTarget(analysis.report, current.x);
    if (!target) return;
    clearPointer();
    stopSweep();
    activateCurve(1);
    setTrace(true);
    result = undefined;
    challenge = { ...target, deadline: performance.now() + 30_000 };
    updateChallenge();
    countdown.textContent = '30 sec';
    challengeTimer = setInterval(() => {
      const left = challenge.deadline - performance.now();
      if (left <= 0) endChallenge('timeout');
      else countdown.textContent = `${Math.ceil(left / 1000)} sec`;
    }, 150);
    setCaption(`Find the ${target.name} by ear. Press Enter or tap Mark.`);
    moveTo(analysis.report.range.xmin);
    drawPlot();
    graph.focus({ preventScroll: true });
  }

  function markPosition() {
    if (challenge) endChallenge(performance.now() < challenge.deadline ? 'marked' : 'timeout');
  }

  function loadEquations(requested = active) {
    const expressions = [first.value.trim(), second.value.trim()];
    const inputs = [first, second];
    const messages = [];
    expressions.forEach((expression, index) => {
      let invalid = false;
      if (index === 0 || expression) {
        try { parseExpression(expression); }
        catch (error) {
          invalid = true;
          messages.push(`Curve ${index + 1}. ${error.message}.`);
        }
      }
      inputs[index].setAttribute('aria-invalid', String(invalid));
    });
    const match = presets.findIndex(pair => pair.every((expression, index) => expression === expressions[index]));
    preset.value = match < 0 ? '' : String(match);
    if (messages.length) {
      errors.textContent = `${messages.join(' ')} Showing the last valid graph.`;
      syncURL();
      return false;
    }

    if (!committed || expressions.some((expression, index) => expression !== committed[index])) {
      let next;
      try {
        next = expressions.filter(Boolean).map((expression, index) => {
          const other = expressions[1 - index];
          const analysis = analyze(expression, other ? { with: other } : {});
          return { analysis, radius: cueDistance(analysis.report), events: cueEvents(analysis.report) };
        });
      } catch (error) {
        errors.textContent = `Unable to update the graph. ${error.message}.`;
        syncURL();
        return false;
      }
      clearPointer();
      stopSweep();
      disposeSonifier();
      if (challenge) endChallenge('canceled');
      curves = next;
      committed = expressions;
      result = undefined;
    }
    errors.textContent = '';
    activateCurve(requested);
    updateChallenge();
    drawPlot();
    return true;
  }

  function toggleSweep() {
    if (challenge) return;
    if (frame !== undefined) {
      stopSweep();
      paused = true;
      drawCursor();
      setCaption(captionFor(current));
      return;
    }

    clearPointer();
    const { xmin, xmax } = activeCurve().analysis.report.range;
    let x = paused ? current.x : xmin;
    let last = performance.now();
    paused = false;
    play.textContent = 'Pause';
    moveTo(x, { playTone: true, paint: !reducedMotion.matches });
    function tick(now) {
      if (now - last >= 30) {
        const next = Math.min(xmax, x + (xmax - xmin) * (now - last) / (Number(speed.value) * 1000));
        const finished = next === xmax;
        moveTo(next, { previousX: x, playTone: true, immediate: finished, paint: finished || !reducedMotion.matches });
        x = next;
        last = now;
        if (finished) {
          frame = undefined;
          play.textContent = 'Play';
          return;
        }
      }
      frame = requestAnimationFrame(tick);
    }
    frame = requestAnimationFrame(tick);
  }

  function tracePointer(event, previousX) {
    const rect = canvas.getBoundingClientRect();
    if (!plot) return;
    const scale = rect.width / plot.width;
    const x = pointerToX(event.clientX, {
      left: rect.left + plot.left * scale, width: (plot.right - plot.left) * scale
    }, activeCurve().analysis.report.range);
    moveTo(x, { previousX, playTone: true, haptics: pointer.touch, immediate: previousX === undefined });
  }

  graph.addEventListener('pointerdown', event => {
    if (!traceOn || !event.isPrimary || event.button !== 0 || pointer) return;
    event.preventDefault();
    graph.focus({ preventScroll: true });
    stopSweep();
    pointer = { id: event.pointerId, touch: event.pointerType === 'touch' };
    graph.setPointerCapture(pointer.id);
    tracePointer(event);
    heldTone = setInterval(() => soundAt(current.x, current.x, pointer.touch), 95);
  });
  graph.addEventListener('pointermove', event => {
    if (event.pointerId === pointer?.id) tracePointer(event, current.x);
  });
  graph.addEventListener('pointerup', event => {
    if (event.pointerId !== pointer?.id) return;
    clearPointer();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    graph.addEventListener(type, event => {
      if (event.pointerId === pointer?.id) clearPointer();
    });
  }

  graph.addEventListener('keydown', event => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key.toLowerCase();
    const { xmin, xmax } = activeCurve().analysis.report.range;
    if (['arrowleft', 'arrowright', 'home', 'end'].includes(key)) {
      event.preventDefault();
      clearPointer();
      if (frame !== undefined || paused) stopSweep();
      const previousX = key === 'home' || key === 'end' ? undefined : current.x;
      // Count whole keyboard steps without snapping positions from tracing or playback.
      const stepsPerUnit = 200 / (xmax - xmin);
      const position = current.x * stepsPerUnit;
      const step = event.shiftKey ? 10 : 1;
      const move = delta => Number.isInteger(position)
        ? (position + delta) / stepsPerUnit : current.x + delta / stepsPerUnit;
      const next = { arrowleft: move(-step), arrowright: move(step), home: xmin, end: xmax }[key];
      moveTo(next, { previousX, playTone: true });
    } else if (key === 'arrowup' || key === 'arrowdown') {
      event.preventDefault();
      if (!challenge && curves.length > 1) activateCurve(active === 1 ? 2 : 1, true);
    } else if (key === ' ' || key === 'r' || key === 'd'
      || (challenge && (key === 'enter' || key === 'escape'))) {
      event.preventDefault();
      if (event.repeat) return;
      if (key === ' ') toggleSweep();
      if (key === 'enter') markPosition();
      if (key === 'escape') endChallenge('canceled');
      if (key === 'r' || (key === 'd' && challenge)) speak(caption.textContent);
      if (key === 'd' && !challenge) {
        const other = committed[active === 1 ? 1 : 0];
        speak(describeInEnglish(describe(committed[active - 1], other ? { with: other } : {}), active));
      }
    }
  });

  function updateVolume() {
    byId('volume-value').textContent = `${volume.value}%`;
    volume.setAttribute('aria-valuetext', `${volume.value} percent`);
    masterGain?.gain.setTargetAtTime(Number(volume.value) / 100, audioContext.currentTime, 0.02);
  }

  function updateSpeed() {
    byId('speed-value').textContent = `${speed.value} sec`;
    speed.setAttribute('aria-valuetext', `${speed.value} seconds per sweep`);
  }

  // Draw the static plot once per viewport or data change. Only the cursor moves between frames.
  const base = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const background = base.getContext('2d');
  let plot;
  let colors;

  function drawPlot() {
    if (!ctx || !background || !curves.length) return;
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const ratio = devicePixelRatio || 1;
    base.width = canvas.width = Math.round(width * ratio);
    base.height = canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    background.setTransform(ratio, 0, 0, ratio, 0, 0);

    const style = getComputedStyle(document.documentElement);
    colors = Object.fromEntries(['page', 'ink', 'grid', 'curve-first', 'curve-second', 'cursor', 'ring']
      .map(name => [name, style.getPropertyValue(`--${name}`).trim()]));

    const left = 30;
    const right = width - 26;
    const top = 20;
    const bottom = height - 29;
    const ranges = curves.map(({ analysis }) => valueRange(analysis.samples));
    const floor = Math.min(-2, ...ranges.map(range => range.min));
    const ceiling = Math.max(2, ...ranges.map(range => range.max));
    const margin = ceiling * 0.12 - floor * 0.12;
    const min = Math.max(-Number.MAX_VALUE, floor - margin);
    const max = Math.min(Number.MAX_VALUE, ceiling + margin);
    const halfSpan = max / 2 - min / 2;
    const { xmin, xmax } = curves[0].analysis.report.range;
    const px = x => left + (x - xmin) / (xmax - xmin) * (right - left);
    const py = y => {
      const fraction = (y / 2 - min / 2) / halfSpan;
      return bottom - Math.max(-4, Math.min(5, fraction)) * (bottom - top);
    };
    plot = { width, height, left, right, top, bottom, px, py };

    const pen = background;
    const axisX = px(0);
    const axisY = py(0);
    const roughStep = halfSpan / 4;
    const unit = 10 ** Math.floor(Math.log10(roughStep));
    const stepY = ([1, 2, 5, 10].find(factor => factor >= roughStep / unit) ?? 10) * unit;
    const yTicks = [];
    for (let index = Math.ceil(min / stepY); index <= Math.floor(max / stepY); index++) yTicks.push(index * stepY);

    pen.lineWidth = 1;
    if (!challenge) {
      pen.strokeStyle = colors.grid;
      pen.beginPath();
      for (let x = xmin; x <= xmax; x += 0.5) {
        pen.moveTo(px(x), top);
        pen.lineTo(px(x), bottom);
      }
      for (const y of yTicks) {
        pen.moveTo(left, py(y));
        pen.lineTo(right, py(y));
      }
      pen.stroke();
    }

    pen.strokeStyle = pen.fillStyle = colors.ink;
    pen.lineWidth = 1.5;
    pen.beginPath();
    pen.moveTo(left, axisY);
    pen.lineTo(right + 5, axisY);
    pen.lineTo(right, axisY - 4);
    pen.moveTo(right + 5, axisY);
    pen.lineTo(right, axisY + 4);
    pen.moveTo(axisX, bottom);
    pen.lineTo(axisX, top - 6);
    pen.lineTo(axisX - 4, top - 1);
    pen.moveTo(axisX, top - 6);
    pen.lineTo(axisX + 4, top - 1);
    pen.stroke();

    pen.font = '600 14px system-ui';
    pen.textBaseline = 'middle';
    pen.fillText('y', axisX + 9, 13);
    pen.fillText('x', right + 10, axisY);
    pen.font = '12px system-ui';
    pen.textAlign = 'right';
    for (const y of yTicks) {
      if (y !== 0 && Math.abs(py(y) - axisY) > 12) pen.fillText(formatNumber(y), axisX - 7, py(y));
    }
    pen.textAlign = 'center';
    for (let x = xmin; x <= xmax; x++) {
      if (x !== 0) pen.fillText(formatNumber(x), px(x), Math.min(axisY + 15, height - 10));
    }
    pen.textAlign = 'left';
    pen.fillText('0', axisX + 5, Math.min(axisY + 15, height - 10));

    if (!challenge) {
      pen.save();
      pen.beginPath();
      pen.rect(left - 5, top - 5, right - left + 10, bottom - top + 10);
      pen.clip();
      curves.forEach(({ analysis }, index) => {
        const color = colors[index === 0 ? 'curve-first' : 'curve-second'];
        pen.strokeStyle = color;
        pen.lineWidth = 3;
        pen.lineCap = 'round';
        pen.lineJoin = 'round';
        pen.setLineDash(index === 0 ? [] : [8, 6]);
        pen.beginPath();
        let connected = false;
        analysis.samples.forEach(({ x, y }, i) => {
          if (y === null) {
            connected = false;
            return;
          }
          if (connected && !analysis.cuts.has(i - 1)) pen.lineTo(px(x), py(y));
          else pen.moveTo(px(x), py(y));
          connected = true;
        });
        pen.stroke();
      });
      pen.setLineDash([]);
      curves.forEach(({ events }, index) => {
        const color = colors[index === 0 ? 'curve-first' : 'curve-second'];
        for (const { kind, point } of events) {
          if (index === 1 && kind === 'intersection') continue;
          pen.fillStyle = color;
          pen.strokeStyle = colors.page;
          pen.lineWidth = 1.5;
          pen.beginPath();
          pen.arc(px(point.x), py(point.y), kind === 'intersection' ? 5 : 4, 0, Math.PI * 2);
          pen.fill();
          pen.stroke();
        }
      });
      pen.restore();
    }
    drawCursor();
  }

  function drawCursor() {
    if (!plot || !ctx) return;
    const { width, height, px, py, top, bottom } = plot;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(base, 0, 0, width, height);
    if (challenge || !current) return;

    function dot(point, radius, color) {
      const y = py(point.y);
      if (point.y === null || y < top - 3 || y > bottom + 3) return;
      ctx.fillStyle = color;
      ctx.strokeStyle = colors.ring;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(px(point.x), y, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    if (result) {
      const annotations = [
        [result.target, 'Target', colors['curve-first'], bottom - 12],
        [result.marked, 'Your mark', colors.ink, bottom - 38]
      ];
      for (const [point, label, color, y] of annotations) {
        if (!point) continue;
        const x = px(point.x);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(x, top);
        ctx.lineTo(x, bottom);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.font = '600 13px system-ui';
        ctx.textBaseline = 'middle';
        const box = ctx.measureText(label).width + 12;
        const labelX = Math.max(4, Math.min(width - box - 4, x - box / 2));
        ctx.fillStyle = colors.page;
        ctx.fillRect(labelX, y - 10, box, 20);
        ctx.fillStyle = color;
        ctx.fillText(label, labelX + 6, y);
        dot(point, label === 'Target' ? 8 : 6, color);
      }
    } else {
      dot(current, 6, colors.cursor);
    }
  }

  equations.addEventListener('submit', event => {
    event.preventDefault();
    clearTimeout(editTimer);
    loadEquations();
  });
  for (const input of [first, second]) {
    input.addEventListener('input', () => {
      clearTimeout(editTimer);
      editTimer = setTimeout(loadEquations, 220);
    });
  }
  preset.addEventListener('change', () => {
    if (preset.value === '') return;
    clearTimeout(editTimer);
    [first.value, second.value] = presets[Number(preset.value)];
    loadEquations(1);
  });
  for (const type of ['pointerdown', 'keydown', 'click']) {
    document.addEventListener(type, unlockSound, { capture: true });
  }
  play.addEventListener('click', toggleSweep);
  trace.addEventListener('click', () => setTrace(!traceOn));
  challengeButton.addEventListener('click', () => challenge ? endChallenge('canceled') : startChallenge());
  mark.addEventListener('click', markPosition);
  volume.addEventListener('input', updateVolume);
  speed.addEventListener('input', updateSpeed);
  contrast.addEventListener('click', () => {
    setContrast(contrast.getAttribute('aria-pressed') !== 'true');
    syncURL();
    drawPlot();
  });
  window.addEventListener('popstate', () => {
    clearTimeout(editTimer);
    const next = readURLState(location.search);
    [first.value, second.value] = [next.f, next.g];
    setContrast(next.contrast);
    if (!loadEquations(next.active)) drawPlot();
  });

  setContrast(initial.contrast);
  updateBest();
  updateVolume();
  updateSpeed();
  if (!loadEquations(initial.active)) {
    [first.value, second.value] = presets[0];
    loadEquations(1);
    [first.value, second.value] = [initial.f, initial.g];
    loadEquations(initial.active);
  }
  new ResizeObserver(drawPlot).observe(canvas);
}

if (typeof window !== 'undefined') {
  window.SonicGraph = { describe, analyze: describe, version: '1.0.0' };
  if (document.getElementById('graph')) startApp();
}
