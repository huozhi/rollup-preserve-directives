import { runTests } from './run-tests'
import { rollup } from 'rollup';

describe('preserve-directive (rollup 4)', () => {
  runTests(rollup, 4);
});
