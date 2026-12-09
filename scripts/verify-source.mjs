import { readdir, readFile } from 'node:fs/promises';
import { extname, relative, resolve } from 'node:path';
import { parse } from '@babel/parser';

const excluded = new Set([
  'node_modules',
  '.git',
  '.local',
  'dist',
  'web-dist',
  'playwright-report',
  'test-results',
  'coverage',
]);
const codeExtensions = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.mjs',
  '.css',
  '.sql',
  '.html',
  '.yaml',
  '.yml',
]);
const failures = [];
let inspected = 0;

async function visit(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (excluded.has(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) {
      await visit(path);
      continue;
    }
    const extension = extname(path);
    if (!codeExtensions.has(extension) && !entry.name.startsWith('Dockerfile')) continue;
    inspected += 1;
    const text = await readFile(path, 'utf8');
    const comments = new Set();
    if (['.ts', '.tsx', '.js', '.mjs'].includes(extension)) {
      const plugins = [];
      if (extension === '.ts' || extension === '.tsx') plugins.push('typescript');
      if (extension === '.tsx') plugins.push('jsx');
      const source = parse(text, { sourceType: 'unambiguous', plugins });
      for (const comment of source.comments ?? []) comments.add(comment.start);
    } else {
      const expressions =
        extension === '.html'
          ? [/<!--/g]
          : extension === '.css'
            ? [/\/\*/g]
            : extension === '.sql'
              ? [/^\s*--/gm, /\/\*/g]
              : [/^\s*#/gm];
      for (const expression of expressions)
        for (const match of text.matchAll(expression)) comments.add(match.index);
    }
    if (comments.size) failures.push(relative(process.cwd(), path) + ': contains source comments');
  }
}

await visit(process.cwd());
if (failures.length) {
  console.error(failures.join('\n'));
  process.exitCode = 1;
} else
  console.log(
    'Source policy passed: ' + inspected + ' code/configuration files contain no comments.',
  );
