import fs from 'fs';
import os from 'os';
import path from 'path';
import { rollup as rollup4 } from 'rollup';
import { rollup as rollup5 } from 'rollup5';
import preserveDirectives from '../src';

describe.each([
  ['rollup 4', rollup4],
  ['rollup 5', rollup5 as unknown as typeof rollup4],
])('output directives (%s)', (_, rollupImpl) => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preserve-directives-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const warnings: string[] = [];
  const build = async (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
      fs.writeFileSync(path.join(dir, name), content);
    }
    warnings.length = 0;
    const bundle = await rollupImpl({
      input: path.join(dir, 'index.js'),
      plugins: [preserveDirectives()] as any,
      onwarn(warning) {
        warnings.push(String(warning.pluginCode ?? warning.code));
      },
    });
    const { output } = await bundle.generate({ format: 'esm' });
    return output[0].code;
  };

  it('keeps quotes in directives', async () => {
    const code = await build({
      'index.js': `"use 'x'"\n'use \\'y\\' "z"'\nexport const a = 1\n`,
    });
    expect(code).toMatch(/^"use 'x'";\n"use 'y' \\"z\\"";\n/);
  });

  it('warns about client and server directives in one chunk', async () => {
    await build({
      'index.js': `'use client'\nexport { b } from './b.js'\n`,
      'b.js': `'use server'\nexport const b = 1\n`,
    });
    expect(warnings).toContain('CONFLICTING_DIRECTIVES');
    await build({ 'index.js': `'use client'\nexport const a = 1\n` });
    expect(warnings).not.toContain('CONFLICTING_DIRECTIVES');
  });
});
