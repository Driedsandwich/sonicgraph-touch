import test from 'node:test';
import assert from 'node:assert/strict';

// Exercise the page's event handlers with a local URL and a silent browser.
async function openApp(t, expression) {
  const elements = new Map();
  const context = new Proxy({}, { get: () => () => {} });
  const element = () => ({
    dataset: {}, attributes: new Map(), listeners: new Map(),
    setAttribute(name, value) { this.attributes.set(name, value); },
    getAttribute(name) { return this.attributes.get(name); },
    addEventListener(type, fn) { this.listeners.set(type, fn); },
    send(type, event = {}) { this.listeners.get(type)?.({ preventDefault() {}, ...event }); },
    getContext() { return context; },
    getBoundingClientRect() { return { left: 0, width: 456, height: 240 }; },
    focus() {}, setPointerCapture() {}, hasPointerCapture() { return false; }
  });
  const byId = id => {
    if (!elements.has(id)) elements.set(id, element());
    return elements.get(id);
  };
  const location = new URL('http://localhost/');
  location.search = new URLSearchParams({ f: expression, g: '' });
  const globals = {
    location,
    localStorage: { getItem() { return null; } },
    history: { replaceState(state, title, url) { location.href = url; } },
    window: element(),
    document: { ...element(), getElementById: byId, createElement: element, documentElement: element() },
    matchMedia: () => ({ matches: false }),
    devicePixelRatio: 1,
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    ResizeObserver: class { observe() {} }
  };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else delete globalThis[name];
    });
  }
  await import(`../app.js?test=${encodeURIComponent(t.name)}`);
  const key = (key, shiftKey = false) => byId('graph').send('keydown', { key, shiftKey });
  return { byId, key };
}

test('mixed keyboard steps return to the exact domain boundary', async t => {
  const { byId, key } = await openApp(t, 'ln(x)');
  key('ArrowRight', true);
  for (let i = 0; i < 10; i++) key('ArrowLeft');
  assert.equal(byId('caption').textContent, 'Undefined at x = 0.');
  key('Home');
  for (let i = 0; i < 100; i++) key('ArrowRight');
  assert.equal(byId('caption').textContent, 'Undefined at x = 0.');
});

test('a crossed root does not hide an undefined destination from the read key', async t => {
  const { byId, key } = await openApp(t, '1/x-4');
  key('ArrowRight', true);
  key('ArrowLeft', true);
  key('r');
  assert.equal(byId('caption').textContent, 'Near a vertical asymptote at x = 0.');
  assert.match(byId('speech-status').textContent, /Near a vertical asymptote at x = 0\./);
});
