import type { Plugin } from 'rollup'
import type { Node } from 'estree'
import { extname } from 'path'
import MagicString from 'magic-string'

const availableESExtensionsRegex = /\.(m|c)?(j|t)sx?$/
const directiveRegex = /^use (\w+)$/

/**
 * What this plugin finds in a module, kept in the module's `meta` under
 * `preserveDirectives`. Rollup caches it with the transformed module, so it is
 * up to date with the code in watch mode and when a cache is reused.
 */
interface PreserveDirectiveMeta {
  directives: string[]
  shebang: string | null
}

/**
 * Whether the code at `start`, past whitespace and comments, is a string
 * literal: the only way a directive prologue can begin.
 */
function startsWithStringLiteral(code: string, start: number): boolean {
  let i = start
  const length = code.length
  while (i < length) {
    const char = code.charCodeAt(i)
    // Whitespace, line terminators and the byte order mark
    if (
      char === 32 || char === 9 || char === 10 || char === 13 || char === 11 ||
      char === 12 || char === 0xa0 || char === 0xfeff || char === 0x2028 ||
      char === 0x2029 || (char > 127 && /\s/.test(code[i]))
    ) {
      i++
    } else if (char === 47 /* / */ && code.charCodeAt(i + 1) === 47) {
      while (i < length && !/[\n\r\u2028\u2029]/.test(code[i])) i++
    } else if (char === 47 && code.charCodeAt(i + 1) === 42 /* * */) {
      const end = code.indexOf('*/', i + 2)
      if (end === -1) return false
      i = end + 2
    } else {
      return char === 39 /* ' */ || char === 34 /* " */
    }
  }
  return false
}

/**
 * Removes the ranges so that every other character stays at its line and
 * column, and no source map is needed. A range with only whitespace after it
 * on its line is deleted with the whitespace around it. Otherwise later code
 * on the line would move, so the range becomes spaces instead.
 */
function blankOut(code: string, ranges: [number, number][]): string {
  let result = ''
  let last = 0
  for (let [start, end] of ranges) {
    let lineEnd = end
    while (lineEnd < code.length && (code[lineEnd] === ' ' || code[lineEnd] === '\t')) lineEnd++
    const restIsBlank = lineEnd === code.length || /[\r\n\u2028\u2029]/.test(code[lineEnd])
    if (restIsBlank) {
      while (start > last && (code[start - 1] === ' ' || code[start - 1] === '\t')) start--
      result += code.slice(last, start)
      last = lineEnd
    } else {
      result += code.slice(last, start) + ' '.repeat(end - start)
      last = end
    }
  }
  return result + code.slice(last)
}

function readMeta(
  getModuleInfo: (id: string) => { meta: Record<string, any> } | null,
  id: string,
): PreserveDirectiveMeta | undefined {
  return getModuleInfo(id)?.meta.preserveDirectives
}

function preserveDirectives(): Plugin {
  return {
    name: 'preserve-directives',
    transform: {
      order: 'post',
      handler(code, id) {
        const ext = extname(id)
        if (!availableESExtensionsRegex.test(ext)) {
          return null;
        }

        // Ranges of `code` to blank out, see `blankOut`
        const removed: [number, number][] = [];
        let shebang: string | null = null;
        const directives = new Set<string>();

        /**
         * Here we are making 3 assumptions:
         * - shebang can only be at the first line of the file, otherwise it will not be recognized
         * - shebang can only contains one line
         * - shebang must starts with # and !
         *
         * Those assumptions are also made by acorn, babel and swc:
         *
         * - acorn: https://github.com/acornjs/acorn/blob/8da1fdd1918c9a9a5748501017262ce18bb2f2cc/acorn/src/state.js#L78
         * - babel: https://github.com/babel/babel/blob/86fee43f499c76388cab495c8dcc4e821174d4e0/packages/babel-parser/src/tokenizer/index.ts#L574
         * - swc: https://github.com/swc-project/swc/blob/7bf4ab39b0e49759d9f5c8d7f989b3ed010d81a7/crates/swc_ecma_parser/src/lexer/mod.rs#L204
         */
        if (code[0] === '#' && code[1] === '!') {
          let firstNewLineIndex = 0;

          for (let i = 2, len = code.length; i < len; i++) {
            const charCode = code.charCodeAt(i);
            if (charCode === 10 || charCode === 13 || charCode === 0x2028 || charCode === 0x2029) {
              firstNewLineIndex = i;
              break;
            }
          }

          if (firstNewLineIndex) {
            shebang = code.slice(0, firstNewLineIndex)

            removed.push([0, firstNewLineIndex]);
          }
        }

        // Directives are string literal statements at the very start of a
        // module. Most modules start with something else, and are not parsed.
        if (startsWithStringLiteral(code, shebang === null ? 0 : shebang.length + 1)) {
          /**
           * rollup's built-in parser returns an extended version of ESTree Node.
           */
          let ast: null | Node = null;
          try {
            // The original code, shebang included, so that node positions are
            // positions in `code`.
            // Rollup 5 types the result as its own readonly AST, which is
            // ESTree compatible for what is read here.
            ast = this.parse(code, {
              allowReturnOutsideFunction: true,
            }) as unknown as Node;
          } catch (e) {
            this.warn({
              code: 'PARSE_ERROR',
              message: `[rollup-preserve-directives]: failed to parse "${id}" and extract the directives. make sure you have added "rollup-preserve-directives" to the last of your plugins list, after swc/babel/esbuild/typescript or any other transform plugins.`
            });

            return null;
          }

          // Exit if the root of the AST is not a Program
          if (ast.type !== 'Program') {
            return null;
          }

          for (const node of ast.body) {
            // Only parse the top level directives, once reached to the first non statement literal node, stop parsing
            if (node.type !== 'ExpressionStatement') {
              break;
            }

            let directive: string | null = null;
            /**
             * rollup and estree defines `directive` field on the `ExpressionStatement` node:
             * https://github.com/rollup/rollup/blob/fecf0cfe14a9d79bb0eff4ad475174ce72775ead/src/ast/nodes/ExpressionStatement.ts#L10
             */
            if ('directive' in node) {
              directive = node.directive;
            } else if (node.expression.type === 'Literal' && typeof node.expression.value === 'string' && directiveRegex.test(node.expression.value)) {
              directive = node.expression.value;
            }

            if (directive) {
              directives.add(directive);

              /**
               * rollup has extended acorn node with the `start` and the `end` field
               * https://github.com/rollup/rollup/blob/fecf0cfe14a9d79bb0eff4ad475174ce72775ead/src/ast/nodes/shared/Node.ts#L33
               *
               * However, typescript doesn't know that, so we add type guards for typescript
               * to infer.
               */
              if (
                'start' in node
                && typeof node.start === 'number'
                && 'end' in node
                && typeof node.end === 'number'
              ) {
                removed.push([node.start, node.end]);
              }
            }
          }
        }

        if (!removed.length) {
          // If nothing has changed, we can avoid the expensive `toString()` and `generateMap()` calls
          return null;
        }

        const metaState: { preserveDirectives: PreserveDirectiveMeta } = {
          preserveDirectives: {
            directives: Array.from(directives),
            shebang,
          }
        }

        return {
          code: blankOut(code, removed),
          // Nothing has moved, so the mappings of the code are still right.
          map: null,
          meta: metaState
        }
      }
    },
    renderChunk(code, chunk, { sourcemap }) {
      const outputDirectives = chunk.moduleIds
        .map((id) => readMeta(this.getModuleInfo, id)?.directives ?? null)
        .reduce<Set<string>>((acc, directives) => {
          if (directives) {
            directives.forEach((directive) => acc.add(directive));
          }
          return acc;
        }, new Set());

      let magicString: MagicString | null = null

      if (outputDirectives.has('use client') && outputDirectives.has('use server')) {
        this.warn({
          code: 'CONFLICTING_DIRECTIVES',
          message: `[rollup-preserve-directives]: chunk "${chunk.fileName}" has both 'use client' and 'use server' modules, and gets both directives. Split them into separate chunks, for example with \`output.manualChunks\`.`,
        })
      }

      if (outputDirectives.size) {
        magicString ||= new MagicString(code)
        magicString.prepend(`${Array.from(outputDirectives).map(quoteDirective).join('\n')}\n`)
      }
      // determine if any of the modules have a shebang
      // if so, prepend it to the output
      const shebang = chunk.facadeModuleId
        ? readMeta(this.getModuleInfo, chunk.facadeModuleId)?.shebang ?? null
        : null
      if (shebang) {
        magicString ||= new MagicString(code)
        magicString.prepend(`${shebang}\n`)
      }

      // Neither directives nor a shebang is present, no change is needed
      if (!magicString) {
        return null
      }

      return {
        code: magicString.toString(),
        map: sourcemap ? magicString.generateMap({ hires: 'boundary' }) : null
      }
    },

    // The directives rollup warns about are the ones this plugin moves to the
    // top of each chunk. Every other log passes through as it is.
    onLog(level, log) {
      if (log.code === 'MODULE_LEVEL_DIRECTIVE' && level === 'warn') {
        return false
      }
      return
    },
  }
}

/**
 * The statement for a directive. Rollup gives the directive's value, with
 * escapes already applied, so quotes, backslashes and line breaks in it are
 * escaped again.
 */
function quoteDirective(directive: string): string {
  return /['\\\r\n\u2028\u2029]/.test(directive)
    ? `${JSON.stringify(directive)};`
    : `'${directive}';`
}

export default preserveDirectives;
export const preserveDirective = preserveDirectives;
export { type PreserveDirectiveMeta }
