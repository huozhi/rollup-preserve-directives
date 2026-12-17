import { runTests } from './run-tests'
import { rollup } from 'rollup5';

describe('preserve-directive (rollup 5)', () => {
  // @ts-expect-error -- rollup 5 types differ from the rollup 4 ones the tests use
  runTests(rollup, 5);
});
