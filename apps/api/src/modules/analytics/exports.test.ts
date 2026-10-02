import { afterAll, expect, it } from 'vitest';
import { csvCell } from './exports.js';
import { redis } from '../../config.js';
afterAll(() => redis.disconnect());
it.each(['=SUM(1,2)', '+1+2', '-1+2', '@SUM(A1)', '  =A1', '\tHello', '\u0000=A1'])(
  'neutralizes spreadsheet formula prefixes: %j',
  (value) => expect(csvCell(value)).toBe(`'${value}`),
);
it.each(['Normal name', 'Quoted, name', 'नमस्ते', ''])(
  'preserves ordinary CSV content: %j',
  (value) => expect(csvCell(value)).toBe(value),
);
