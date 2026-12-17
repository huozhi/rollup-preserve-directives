import fs from 'fs';
import os from 'os';
import path from 'path';
import { rollup as rollup4 } from 'rollup';
import { rollup as rollup5 } from 'rollup5';
import preserveDirectives from '../src';

describe.each([
  ['rollup 4', rollup4],
  ['rollup 5', rollup5 as unknown as typeof rollup4],
])('logs (%s)', (_, rollupImpl) => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preserve-directives-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('passes the logs of other plugins through once', async () => {
    fs.writeFileSync(path.join(dir, 'index.js'), `'use client'\nexport const a = 1\n`);
    const logs: string[] = [];
    const noisy = {
      name: 'noisy',
      buildStart(this: any) {
        this.info('an info');
        this.warn('a warning');
      },
    };
    await rollupImpl({
      input: path.join(dir, 'index.js'),
      plugins: [noisy, preserveDirectives()] as any,
      logLevel: 'info',
      onLog(level, log) {
        if (log.plugin === 'noisy') logs.push(`${level}: ${log.message}`);
      },
    });
    expect(logs).toEqual([
      'info: [plugin noisy] an info',
      'warn: [plugin noisy] a warning',
    ]);
  });
});
