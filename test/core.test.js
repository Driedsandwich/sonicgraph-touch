import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, ExpressionSyntaxError, parseExpression } from '../index.js';

function enclosed(estimate, expectedX, expectedY) {
  assert.ok(estimate && Number.isFinite(estimate.xError) && estimate.xError >= 0);
  assert.ok(Math.abs(estimate.x - expectedX) <= estimate.xError,
    `x = ${estimate.x} ± ${estimate.xError} should cover ${expectedX}`);
  if (expectedY !== undefined) {
    assert.ok(Number.isFinite(estimate.yError) && estimate.yError >= 0);
    assert.ok(Math.abs(estimate.y - expectedY) <= estimate.yError,
      `y = ${estimate.y} ± ${estimate.yError} should cover ${expectedY}`);
  }
}

test('operator precedence, right-associative powers and implicit multiplication', () => {
  assert.equal(parseExpression('2x + 3(x + 1) − (x+1)2')(2), 7);
  assert.equal(parseExpression('-x^2')(3), -9);
  assert.equal(parseExpression('(-x)^2')(3), 9);
  assert.equal(parseExpression('2^3^2')(0), 512);
  assert.equal(parseExpression('2^-3 + 8/4/2')(0), 1.125);
});

test('radian functions, constants, decimal and scientific forms', () => {
  assert.equal(parseExpression('sin(pi/2) + cos(0) + tan(0)')(0), 2);
  assert.equal(parseExpression('sqrt(9) + abs(-3) + log(100) + ln(e) + exp(0)')(0), 10);
  assert.equal(parseExpression('1e-2 + .25 + 1.')(0), 1.26);
  assert.equal(parseExpression('2e')(0), 2 * Math.E);
});

test('invalid intermediate values stay undefined', () => {
  for (const expr of ['1/x', 'log(x)', '1/(1/x)', 'sqrt(-1)^0', 'tan(pi/2)', 'exp(1000)']) {
    assert.ok(Number.isNaN(parseExpression(expr)(0)), expr);
  }
});

test('bad expressions produce English messages with positions', () => {
  assert.throws(() => parseExpression('x +\n )'), error => {
    assert.ok(error instanceof ExpressionSyntaxError);
    assert.equal(error.position, 5);
    assert.equal(error.line, 2);
    assert.equal(error.column, 2);
    assert.match(error.message, /^Expected .+\(line 2, column 2\)$/);
    return true;
  });
  assert.throws(() => parseExpression('sin(x'), /Expected "\)" \(line 1, column 6\)/);
  assert.throws(() => parseExpression('foo(x)'), /Unknown name "foo".+column 1/);
  assert.throws(() => parseExpression('x = 2'), /Unexpected character "=".+column 3/);
  assert.throws(() => parseExpression('2..3'), /Expected an operator.+column 3/);
});

test('x² − 2 brackets both roots and the minimum', () => {
  const report = describe('x^2-2');
  assert.equal(report.roots.length, 2);
  enclosed(report.roots[0], -Math.SQRT2, 0);
  enclosed(report.roots[1], Math.SQRT2, 0);
  assert.equal(report.extrema[0].type, 'minimum');
  enclosed(report.extrema[0], 0, -2);
});

test('x² − 2 and x intersect at −1 and 2', () => {
  const report = describe('x^2-2', { with: 'x' });
  assert.equal(report.intersections.length, 2);
  enclosed(report.intersections[0], -1, -1);
  enclosed(report.intersections[1], 2, 2);
});

test('sin(x) has two interior extrema on [0, 2π] and three monotone intervals', () => {
  const report = describe('sin(x)', { xmin: 0, xmax: 2 * Math.PI });
  assert.deepEqual(report.extrema.map(point => point.type), ['maximum', 'minimum']);
  enclosed(report.extrema[0], Math.PI / 2, 1);
  enclosed(report.extrema[1], 3 * Math.PI / 2, -1);
  assert.equal(report.roots.length, 3);
  enclosed(report.roots[0], 0, 0);
  enclosed(report.roots[1], Math.PI, 0);
  enclosed(report.roots[2], 2 * Math.PI, 0);
  assert.deepEqual(report.monotonicIntervals.map(item => item.type),
    ['increasing', 'decreasing', 'increasing']);
});

test('1/x separates decreasing branches at the pole and creates no fake intersection', () => {
  const report = describe('1/x', { with: '0' });
  assert.deepEqual(report.roots, []);
  assert.deepEqual(report.intersections, []);
  assert.equal(report.discontinuities.length, 1);
  assert.equal(report.discontinuities[0].type, 'pole');
  enclosed(report.discontinuities[0], 0);
  assert.equal(report.undefinedRegions.length, 1);
  enclosed(report.undefinedRegions[0].start, 0);
  enclosed(report.undefinedRegions[0].end, 0);
  assert.deepEqual(report.monotonicIntervals.map(item => item.type), ['decreasing', 'decreasing']);
  const oneSided = describe('1/x', { xmin: 0, xmax: 1 });
  assert.equal(oneSided.discontinuities[0].type, 'pole');
  enclosed(oneSided.discontinuities[0], 0);
});

test('tan(x) finds off-grid poles without reporting them as roots', () => {
  const report = describe('tan(x)', { xmin: -2, xmax: 2, samples: 2800 });
  assert.equal(report.discontinuities.length, 2);
  assert.ok(report.discontinuities.every(point => point.type === 'pole'));
  enclosed(report.discontinuities[0], -Math.PI / 2);
  enclosed(report.discontinuities[1], Math.PI / 2);
  assert.equal(report.roots.length, 1);
  enclosed(report.roots[0], 0, 0);
  assert.deepEqual(report.extrema, []);
});

test('an even-order off-grid pole is excluded from extrema', () => {
  const report = describe('1/(x-0.1234)^2');
  assert.equal(report.discontinuities.length, 1);
  assert.equal(report.discontinuities[0].type, 'pole');
  enclosed(report.discontinuities[0], 0.1234);
  assert.deepEqual(report.extrema, []);
});

test('log(x) is undefined up to x = 0 and increases on its domain', () => {
  const report = describe('log(x)', { xmin: -2, xmax: 4 });
  assert.equal(report.undefinedRegions.length, 1);
  enclosed(report.undefinedRegions[0].start, -2);
  enclosed(report.undefinedRegions[0].end, 0);
  assert.equal(report.monotonicIntervals.length, 1);
  assert.equal(report.monotonicIntervals[0].type, 'increasing');
  enclosed(report.monotonicIntervals[0].start, 0);
  enclosed(report.roots[0], 1, 0);
});

test('a double root and a tangential intersection are found without a sign change', () => {
  const report = describe('(x-1)^2', { with: '0' });
  assert.equal(report.roots.length, 1);
  assert.equal(report.intersections.length, 1);
  enclosed(report.roots[0], 1, 0);
  enclosed(report.intersections[0], 1, 0);
  assert.deepEqual(describe('(x-1)^2+1e-12').roots, []);
});

test('an extremum bracket can reveal two roots between coarse samples', () => {
  const { roots } = describe('(x-1)^2-1e-8');
  assert.equal(roots.length, 2);
  enclosed(roots[0], 1 - 1e-4, 0);
  enclosed(roots[1], 1 + 1e-4, 0);
});

test('local probing can reveal a small undefined region between coarse samples', () => {
  const { undefinedRegions } = describe('sqrt((x-0.1234)^2-1e-8)');
  assert.equal(undefinedRegions.length, 1);
  enclosed(undefinedRegions[0].start, 0.1234 - 1e-4);
  enclosed(undefinedRegions[0].end, 0.1234 + 1e-4);
});

test('flat zero intervals are described separately from isolated roots', () => {
  const report = describe('abs(x)+x');
  assert.deepEqual(report.roots, []);
  assert.equal(report.zeroIntervals.length, 1);
  enclosed(report.zeroIntervals[0].start, -5);
  enclosed(report.zeroIntervals[0].end, 0);
  assert.deepEqual(report.monotonicIntervals.map(item => item.type), ['constant', 'increasing']);
});

test('coincident curves separate at shared poles', () => {
  const report = describe('1/x', { with: '1/x' });
  assert.deepEqual(report.intersections, []);
  assert.equal(report.coincidentIntervals.length, 2);
  enclosed(report.coincidentIntervals[0].end, 0);
  enclosed(report.coincidentIntervals[1].start, 0);
});

test('a wholly undefined graph has a JSON-serializable report', () => {
  const report = describe('sqrt(-1)');
  assert.equal(report.undefinedRegions.length, 1);
  enclosed(report.undefinedRegions[0].start, -5);
  enclosed(report.undefinedRegions[0].end, 5);
  assert.deepEqual(report.monotonicIntervals, []);
  assert.deepEqual(JSON.parse(JSON.stringify(report)), report);
});

test('invalid sampling options fail with explanatory errors', () => {
  assert.throws(() => describe('x', { xmin: 1, xmax: 1 }), /increasing finite range/);
  assert.throws(() => describe('x', { samples: 2 }), /samples must be an integer/);
  assert.throws(() => describe('x', { xTolerance: 0 }), /positive finite numbers/);
});

const cli = fileURLToPath(new URL('../cli.js', import.meta.url));
function runCli(...args) {
  const dir = mkdtempSync(join(tmpdir(), 'sonicgraph-cli-'));
  const files = [join(dir, 'stdout'), join(dir, 'stderr')];
  const handles = [];
  try {
    for (const file of files) handles.push(openSync(file, 'w'));
    const proc = spawnSync(process.execPath, [cli, ...args], { stdio: ['ignore', ...handles] });
    if (proc.error) throw proc.error;
    const [stdout, stderr] = files.map(file => readFileSync(file, 'utf8'));
    return { status: proc.status, stdout, stderr };
  } finally {
    for (const handle of handles) closeSync(handle);
    rmSync(dir, { recursive: true, force: true });
  }
}

test('CLI and JavaScript API produce the same report', () => {
  const output = runCli('x^2-2', '--with', 'x');
  assert.equal(output.status, 0, output.stderr);
  assert.equal(output.stderr, '');
  assert.deepEqual(JSON.parse(output.stdout), describe('x^2-2', { with: 'x' }));
});

test('CLI sends syntax errors to stderr and exits nonzero', () => {
  const output = runCli('x+');
  assert.equal(output.status, 1);
  assert.equal(output.stdout, '');
  assert.match(output.stderr, /Expected .+line 1, column 3/);
});
