import fs from 'fs';
import os from 'os';
import path from 'path';
import { rollup as rollup4 } from 'rollup';
import { rollup as rollup5 } from 'rollup5';
import preserveDirectives from '../src';

describe.each([
  ['rollup 4', rollup4],
  ['rollup 5', rollup5 as unknown as typeof rollup4],
])('rebuilds (%s)', (_, rollupImpl) => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preserve-directives-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const build = async (plugin: ReturnType<typeof preserveDirectives>, cache?: any) => {
    const bundle = await rollupImpl({
      input: path.join(dir, 'index.js'),
      plugins: [plugin] as any,
      cache,
    });
    const { output } = await bundle.generate({ format: 'esm' });
    return { code: output[0].code, cache: bundle.cache };
  };

  it('drops a directive removed from a module', async () => {
    const plugin = preserveDirectives();
    fs.writeFileSync(path.join(dir, 'index.js'), `#!/usr/bin/env node\n'use client'\nexport const a = 1\n`);
    const first = await build(plugin);
    expect(first.code).toMatch(/^#!\/usr\/bin\/env node\n'use client';/);

    fs.writeFileSync(path.join(dir, 'index.js'), `export const a = 1\n`);
    const second = await build(plugin, first.cache);
    expect(second.code).not.toContain('use client');
    expect(second.code).not.toContain('#!');
  });

  it('keeps the directives of cached modules', async () => {
    fs.writeFileSync(path.join(dir, 'index.js'), `'use client'\nexport const a = 1\n`);
    const first = await build(preserveDirectives());
    const second = await build(preserveDirectives(), first.cache);
    expect(second.code).toMatch(/^'use client';/);
  });
});
