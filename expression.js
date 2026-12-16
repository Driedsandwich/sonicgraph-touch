const functions = new Map([
  ['sin', Math.sin], ['cos', Math.cos],
  ['tan', value => Math.abs(Math.cos(value)) <= 4 * Number.EPSILON
    ? NaN : Math.tan(value)],
  ['sqrt', Math.sqrt], ['abs', Math.abs], ['log', Math.log10],
  ['ln', Math.log], ['exp', Math.exp]
]);

const binary = {
  '+': (left, right) => left + right,
  '-': (left, right) => left - right,
  '*': (left, right) => left * right,
  '/': (left, right) => left / right,
  '^': (left, right) => left ** right
};

const precedence = { '+': 1, '-': 1, '*': 2, '/': 2, '^': 4 };
const tokenPattern = /\s+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z_][a-zA-Z_0-9]*|./sy;

export class ExpressionSyntaxError extends SyntaxError {
  constructor(message, source, position) {
    const lines = source.slice(0, position).split(/\r\n|[\n\r]/);
    const line = lines.length;
    const column = lines.at(-1).length + 1;
    super(`${message} (line ${line}, column ${column})`);
    this.name = 'ExpressionSyntaxError';
    this.position = position;
    this.line = line;
    this.column = column;
  }
}

function tokenize(source) {
  const tokens = [];
  let position = 0;
  tokenPattern.lastIndex = 0;
  while (position < source.length) {
    const [value] = tokenPattern.exec(source);
    const start = position;
    position = tokenPattern.lastIndex;
    if (/^\s/.test(value)) continue;
    if (tokens.length === 1024) {
      throw new ExpressionSyntaxError('Expression is too long', source, start);
    }
    if (/^[\d.]/.test(value) && value !== '.') {
      const number = Number(value);
      if (!Number.isFinite(number)) {
        throw new ExpressionSyntaxError('Number is outside the finite range', source, start);
      }
      tokens.push({ kind: 'number', value: number, start });
    } else if (/^[a-zA-Z_]/.test(value)) {
      tokens.push({ kind: 'name', value, start });
    } else if ('+-−*/^()'.includes(value)) {
      tokens.push({ kind: value === '−' ? '-' : value, start });
    } else {
      throw new ExpressionSyntaxError(`Unexpected character "${value}"`, source, start);
    }
  }
  tokens.push({ kind: 'end', start: source.length });
  return tokens;
}

/** Compile an expression to a real-valued function. Undefined values return NaN. */
export function parseExpression(source) {
  if (typeof source !== 'string') throw new TypeError('Expression must be a string');
  const tokens = tokenize(source);
  let index = 0;
  const current = () => tokens[index];
  const fail = (message, token = current()) => {
    throw new ExpressionSyntaxError(message, source, token.start);
  };

  function closeGroup() {
    if (current().kind !== ')') fail('Expected ")"');
    index++;
  }

  function atom(depth) {
    const token = current();
    if (depth > 128) fail('Expression is nested too deeply', token);
    switch (token.kind) {
      case 'number':
        index++;
        return () => token.value;
      case 'name': {
        index++;
        if (token.value === 'x') return x => x;
        if (token.value === 'pi') return () => Math.PI;
        if (token.value === 'e') return () => Math.E;
        const fn = functions.get(token.value);
        if (!fn) fail(`Unknown name "${token.value}"`, token);
        if (current().kind !== '(') fail(`Expected "(" after "${token.value}"`);
        index++;
        const argument = expression(0, depth + 1);
        closeGroup();
        return x => {
          const value = argument(x);
          return Number.isFinite(value) ? fn(value) : NaN;
        };
      }
      case '-': {
        index++;
        const operand = expression(3, depth + 1);
        return x => -operand(x);
      }
      case '(': {
        index++;
        const group = expression(0, depth + 1);
        closeGroup();
        return group;
      }
      default:
        fail('Expected a number, x, a constant, a function, or "("');
    }
  }

  function expression(minimum, depth) {
    let left = atom(depth);
    for (;;) {
      const next = current();
      const previous = tokens[index - 1];
      const implicit = next.kind === 'name' || next.kind === '('
        || (next.kind === 'number' && previous.kind === ')');
      const operation = implicit ? '*' : next.kind;
      const priority = precedence[operation];
      if (priority === undefined || priority < minimum) return left;
      if (!implicit) index++;
      const right = expression(operation === '^' ? priority : priority + 1, depth + 1);
      const lhs = left;
      const apply = binary[operation];
      left = x => {
        const a = lhs(x);
        const b = right(x);
        return Number.isFinite(a) && Number.isFinite(b) ? apply(a, b) : NaN;
      };
    }
  }

  const evaluate = expression(0, 0);
  if (current().kind !== 'end') fail('Expected an operator or the end of the expression');
  return x => {
    if (!Number.isFinite(x)) return NaN;
    const value = evaluate(x);
    return Number.isFinite(value) ? value : NaN;
  };
}
