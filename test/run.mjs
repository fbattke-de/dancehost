// Runs the app tests (test/*.test.tsx): the party and player code against a simulated Spotify.
// The native modules are replaced by test/stubs.ts, so this needs no phone and no internet.
// With arguments, only the files whose names contain one of them: node test/run.mjs library queue
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(here);
const stubs = path.join(here, 'stubs.ts');
const icons = path.join(here, 'icons.ts');
const native =
  /^(react-native|react-native-safe-area-context|expo|expo-router|expo-keep-awake|expo-secure-store|expo-file-system|expo-auth-session|expo-web-browser|react-native-background-actions|@react-native-async-storage\/async-storage)$/;

// Inside node_modules, so the bundles find react there.
const out = mkdtempSync(path.join(root, 'node_modules', '.party-tests-'));
let status = 1;
try {
  const tests = readdirSync(here).filter(
    (f) => /\.test\.tsx?$/.test(f) && (process.argv.length < 3 || process.argv.slice(2).some((a) => f.includes(a))),
  );
  await build({
    entryPoints: tests.map((f) => path.join(here, f)),
    outdir: out,
    bundle: true,
    platform: 'node',
    format: 'cjs',
    jsx: 'automatic',
    sourcemap: 'inline',
    logLevel: 'warning',
    outExtension: { '.js': '.cjs' },
    external: ['react', 'react/jsx-runtime', 'react-test-renderer'],
    plugins: [
      {
        name: 'stubs',
        setup: (b) => {
          b.onResolve({ filter: native }, () => ({ path: stubs }));
          b.onResolve({ filter: /^@expo\/vector-icons/ }, () => ({ path: icons }));
        },
      },
    ],
  });
  const files = readdirSync(out).map((f) => path.join(out, f));
  status = spawnSync(
    process.execPath,
    ['--enable-source-maps', '--no-warnings', '--test', '--test-reporter=spec', ...files],
    {
      stdio: 'inherit',
      env: { ...process.env, NODE_ENV: 'test' },
    },
  ).status;
} finally {
  rmSync(out, { recursive: true, force: true });
}
process.exit(status ?? 1);
