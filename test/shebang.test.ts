import fs from 'fs';
import os from 'os';
import path from 'path';
import { rollup as rollup4 } from 'rollup';
import { rollup as rollup5 } from 'rollup5';
import preserveDirectives from '../src';

describe.each([
  ['rollup 4', rollup4],
  ['rollup 5', rollup5 as unknown as typeof rollup4],
])('shebang (%s)', (_, rollupImpl) => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'preserve-directives-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('removes directives after a shebang shorter than them', async () => {
    fs.writeFileSync(path.join(dir, 'index.js'), `#!/x\n'use client'\nexport const a = 1\n`);
    const bundle = await rollupImpl({
      input: path.join(dir, 'index.js'),
      plugins: [preserveDirectives()] as any,
    });
    const { output } = await bundle.generate({ format: 'esm' });
    expect(output[0].code).toBe(`#!/x\n'use client';\nconst a = 1;\n\nexport { a };\n`);
  });
});
