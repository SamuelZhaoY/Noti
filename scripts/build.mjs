import { cp, mkdir, rm } from 'node:fs/promises';
import * as esbuild from 'esbuild';

const watch = process.argv.includes('--watch');

/** Copies the files that need no bundling, after every (re)build. */
const copyStatic = {
  name: 'copy-static',
  setup(build) {
    build.onEnd(async () => {
      await cp('public', 'dist', { recursive: true });
      await cp('src/editor/editor.html', 'dist/editor.html');
      await cp('src/panel/panel.html', 'dist/panel.html');
    });
  },
};

const common = {
  bundle: true,
  outdir: 'dist',
  target: 'chrome116',
  jsx: 'automatic',
  jsxImportSource: 'preact',
  minify: !watch,
  sourcemap: watch ? 'inline' : false,
  // Content scripts must be valid UTF-8 for Chrome; ASCII output avoids encoding problems.
  charset: 'ascii',
  logLevel: 'info',
};

const configs = [
  {
    ...common,
    format: 'esm',
    entryPoints: { background: 'src/background/index.ts' },
    plugins: [copyStatic],
  },
  {
    ...common,
    format: 'iife',
    entryPoints: {
      content: 'src/content/index.ts',
      editor: 'src/editor/index.ts',
      panel: 'src/panel/index.tsx',
    },
  },
  {
    ...common,
    entryPoints: {
      content: 'src/content/content.css',
      editor: 'src/editor/editor.css',
      panel: 'src/panel/panel.css',
    },
  },
];

await rm('dist', { recursive: true, force: true });
await mkdir('dist', { recursive: true });

if (watch) {
  for (const config of configs) await (await esbuild.context(config)).watch();
} else {
  await Promise.all(configs.map((config) => esbuild.build(config)));
}
