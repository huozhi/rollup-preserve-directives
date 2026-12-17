import fs from 'fs';
import path from 'path';
import { transform } from '@swc/core';
import type { Plugin } from 'rollup';

const extensions = ['.ts', '.tsx', '.js', '.jsx'];

// Compiles the TypeScript and JSX fixtures, before the plugin under test sees
// them. Extensionless relative imports resolve like TypeScript's.
export function swc(): Plugin {
  return {
    name: 'swc',
    resolveId(id, importer) {
      if (!importer || id[0] !== '.') return null;
      const base = path.resolve(path.dirname(importer), id);
      for (const extension of extensions) {
        if (fs.existsSync(base + extension)) return base + extension;
      }
      return null;
    },
    transform(code, id) {
      const extension = path.extname(id);
      // Virtual modules of other plugins are already JavaScript
      if (id[0] === '\0' || !extensions.includes(extension)) return null;
      const typescript = extension === '.ts' || extension === '.tsx';
      return transform(code, {
        filename: id,
        sourceMaps: true,
        jsc: {
          target: 'esnext',
          parser: typescript
            ? { syntax: 'typescript', tsx: extension === '.tsx' }
            : { syntax: 'ecmascript', jsx: extension === '.jsx' },
        },
      });
    },
  };
}
