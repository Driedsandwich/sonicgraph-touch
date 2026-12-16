import { parseArgs } from 'node:util';
import { describe } from './analysis.js';

const usage = 'Usage: node cli.js "EXPRESSION" [--with "EXPRESSION"] '
  + '[--xmin NUMBER] [--xmax NUMBER] [--samples COUNT] '
  + '[--x-tolerance NUMBER] [--y-tolerance NUMBER]';

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      with: { type: 'string' },
      xmin: { type: 'string' },
      xmax: { type: 'string' },
      samples: { type: 'string' },
      'x-tolerance': { type: 'string' },
      'y-tolerance': { type: 'string' },
      help: { type: 'boolean', short: 'h' }
    }
  });
  if (values.help) {
    console.log(usage);
  } else {
    if (positionals.length !== 1) throw new Error(usage);
    const number = flag => {
      if (!Object.hasOwn(values, flag)) return undefined;
      if (!values[flag].trim() || !Number.isFinite(Number(values[flag]))) {
        throw new Error(`--${flag} requires a finite number`);
      }
      return Number(values[flag]);
    };
    console.log(JSON.stringify(describe(positionals[0], {
      with: values.with,
      xmin: number('xmin'),
      xmax: number('xmax'),
      samples: number('samples'),
      xTolerance: number('x-tolerance'),
      yTolerance: number('y-tolerance')
    }), null, 2));
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
