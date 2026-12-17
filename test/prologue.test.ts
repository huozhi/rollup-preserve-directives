import fs from 'fs';
import os from 'os';
import path from 'path';
import { rollup as rollup4 } from 'rollup';
import { rollup as rollup5 } from 'rollup5';
import preserveDirectives from '../src';

describe.each([
  ['rollup 4', rollup4],
  ['rollup 5', rollup5 as unknown as typeof rollup4],
])('directive prologue (%s)', (_, rollupImpl) => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preserve-directives-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const build = async (source: string, sourcemap = false) => {
    fs.writeFileSync(path.join(dir, 'index.js'), source);
    const bundle = await rollupImpl({
      input: path.join(dir, 'index.js'),
      plugins: [preserveDirectives()] as any,
      onwarn() {},
    });
    const { output } = await bundle.generate({ format: 'esm', sourcemap });
    return output[0];
  };

  it('finds directives after comments and a byte order mark', async () => {
    const { code } = await build(`\uFEFF/* license */\n// comment\n"use client"\nexport const a = 1\n`);
    expect(code).toMatch(/^'use client';\n/);
  });

  it('ignores strings after the first statement', async () => {
    const { code } = await build(`console.log(1)\n'use client'\nexport const a = 1\n`);
    expect(code).not.toMatch(/^'use client'/);
  });

  it('keeps source maps right past removed directives', async () => {
    const chunk = await build(
      `#!/usr/bin/env node\n  'use client'; 'use strict'\nexport const value = 1; 'use server'\n`,
      true,
    );
    const lines = chunk.code.split('\n');
    const line = lines.findIndex((text) => text.includes('const value'));
    const column = lines[line].indexOf('value');
    expect(originalPosition(chunk.map!.mappings, line, column)).toEqual({ line: 2, column: 13 });
  });
});

/** The 0-based original position of the segment at or before the generated one. */
function originalPosition(mappings: string, line: number, column: number) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let sourceLine = 0;
  let sourceColumn = 0;
  let found: { line: number; column: number } | null = null;
  mappings.split(';').forEach((group, index) => {
    let generatedColumn = 0;
    for (const segment of group.split(',').filter(Boolean)) {
      const values: number[] = [];
      let value = 0;
      let shift = 0;
      for (const char of segment) {
        const digit = chars.indexOf(char);
        value += (digit & 31) << shift;
        if (digit & 32) {
          shift += 5;
        } else {
          values.push(value & 1 ? -(value >>> 1) : value >>> 1);
          value = 0;
          shift = 0;
        }
      }
      generatedColumn += values[0];
      if (values.length >= 4) {
        sourceLine += values[2];
        sourceColumn += values[3];
      }
      if (index === line && generatedColumn <= column && values.length >= 4) {
        found = { line: sourceLine, column: sourceColumn };
      }
    }
  });
  return found;
}
