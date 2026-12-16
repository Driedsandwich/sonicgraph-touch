import { analyze, createSonifier, cursorState, speakCaption, valueRange } from './index.js';

const form = document.querySelector('#equations');
const expression = document.querySelector('#expression');
const comparison = document.querySelector('#comparison');
const canvas = document.querySelector('#graph');
const slider = document.querySelector('#cursor');
const caption = document.querySelector('#caption');
const status = document.querySelector('#status');
const sweepButton = document.querySelector('#sweep');
const readButton = document.querySelector('#read');
const ctx = canvas.getContext('2d');

let graph;
let sonifier;
let yRange;
let currentState;
let sweeping = false;
let operation = 0;
let audioMessageShown = false;

function draw(state) {
  if (!ctx) return;
  const { xmin, xmax } = graph.report.range;
  const { min, max } = yRange;
  const { width, height } = canvas;
  const xPixel = x => 12 + (x - xmin) / (xmax - xmin) * (width - 24);
  const yPixel = y => {
    const span = max - min;
    let fraction;
    if (span === 0) fraction = y === min ? 0.5 : y < min ? -1 : 2;
    else if (Number.isFinite(span)) fraction = (y - min) / span;
    else fraction = (y / 2 - min / 2) / (max / 2 - min / 2);
    return height - 12 - Math.max(-2, Math.min(3, fraction)) * (height - 24);
  };

  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.beginPath();
  ctx.rect(12, 12, width - 24, height - 24);
  ctx.clip();
  ctx.strokeStyle = '#929292';
  ctx.lineWidth = 1;
  ctx.beginPath();
  if (xmin <= 0 && xmax >= 0) {
    ctx.moveTo(xPixel(0), 12);
    ctx.lineTo(xPixel(0), height - 12);
  }
  if (min <= 0 && max >= 0) {
    ctx.moveTo(12, yPixel(0));
    ctx.lineTo(width - 12, yPixel(0));
  }
  ctx.stroke();

  function curve(samples, cuts, color, dashes) {
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.setLineDash(dashes);
    ctx.beginPath();
    let connected = false;
    for (const [i, point] of samples.entries()) {
      if (point.y === null) {
        connected = false;
        continue;
      }
      const x = xPixel(point.x);
      const y = yPixel(point.y);
      if (connected && !cuts.has(i - 1)) ctx.lineTo(x, y);
      else ctx.moveTo(x, y);
      connected = true;
    }
    ctx.stroke();
  }

  if (graph.comparison) curve(graph.comparison.samples, graph.comparison.cuts, '#694298', [6, 4]);
  curve(graph.samples, graph.cuts, '#185482', []);
  const x = xPixel(state.x);
  ctx.strokeStyle = '#172832';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, 12);
  ctx.lineTo(x, height - 12);
  ctx.stroke();
  if (state.y !== null) {
    ctx.fillStyle = '#172832';
    ctx.beginPath();
    ctx.arc(x, yPixel(state.y), 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
}

function show(state) {
  currentState = state;
  caption.textContent = state.caption;
  slider.setAttribute('aria-valuetext', state.caption);
  draw(state);
}

function stopSweep() {
  operation++;
  sonifier?.stop();
  sweeping = false;
  sweepButton.textContent = 'Play sweep';
}

function loadGraph() {
  try {
    const options = comparison.value.trim() ? { with: comparison.value } : {};
    const next = analyze(expression.value, options);
    stopSweep();
    sonifier?.close().catch(() => {});
    graph = next;
    sonifier = createSonifier(graph);
    yRange = valueRange(graph.samples);
    slider.value = 120;
    show(cursorState(graph, 0));
    return true;
  } catch (error) {
    status.textContent = error.message;
    return false;
  }
}

form.addEventListener('submit', event => {
  event.preventDefault();
  if (loadGraph()) status.textContent = 'Graph updated.';
});

slider.addEventListener('input', async () => {
  if (!graph) return;
  if (sweeping) stopSweep();
  const id = ++operation;
  const { xmin, xmax } = graph.report.range;
  const x = xmin + Number(slider.value) / Number(slider.max) * (xmax - xmin);
  show(cursorState(graph, x));
  try {
    const result = await sonifier.playAt(x);
    if (id === operation && !result.audioAvailable && !audioMessageShown) {
      audioMessageShown = true;
      status.textContent = 'Audio is unavailable. You can still explore with the caption.';
    }
  } catch (error) {
    if (id === operation) status.textContent = error.message;
  }
});

sweepButton.addEventListener('click', async () => {
  if (!graph) return;
  if (sweeping) {
    stopSweep();
    status.textContent = 'Sweep stopped.';
    return;
  }
  const id = ++operation;
  const { xmin, xmax } = graph.report.range;
  sweeping = true;
  sweepButton.textContent = 'Stop sweep';
  status.textContent = 'Sweep started.';
  try {
    const result = await sonifier.sweep({
      onCursor(state) {
        slider.value = Math.round((state.x - xmin) / (xmax - xmin) * Number(slider.max));
        show(state);
      }
    });
    if (id !== operation) return;
    status.textContent = result.audioAvailable ? 'Sweep complete.' : 'Sweep complete. Audio was unavailable.';
  } catch (error) {
    if (id === operation) status.textContent = error.message;
  } finally {
    if (id === operation) {
      sweeping = false;
      sweepButton.textContent = 'Play sweep';
    }
  }
});

readButton.addEventListener('click', () => {
  if (currentState && !speakCaption(currentState.caption)) {
    status.textContent = 'Speech synthesis is unavailable.';
  }
});

loadGraph();
