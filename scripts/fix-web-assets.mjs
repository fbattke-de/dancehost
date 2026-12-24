// Runs after the web export (npm run build:web). Expo puts the pictures of packages, such as the back arrow, into
// dist/assets/node_modules/. Cloudflare Pages and other hosts leave out every folder called node_modules when
// uploading, so this moves them to dist/assets/packages/ and changes the addresses in the code to match.
// It fails if the code still refers to a picture that isn't there.
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const dist = join(import.meta.dirname, '..', 'dist');
const OLD = '/assets/node_modules/';
const NEW = '/assets/packages/';
const files = readdirSync(dist, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .map((f) => join(f.parentPath, f.name));

if (existsSync(join(dist, OLD))) {
  rmSync(join(dist, NEW), { recursive: true, force: true });
  renameSync(join(dist, OLD), join(dist, NEW));
}
const code = files.filter((f) => /\.(js|html|css|json)$/.test(f));
for (const f of code) {
  const text = readFileSync(f, 'utf8');
  if (text.includes(OLD)) writeFileSync(f, text.replaceAll(OLD, NEW));
}

const missing = new Set();
let count = 0;
for (const f of code)
  for (const [address] of readFileSync(f, 'utf8').matchAll(
    /(?<=["'`(])\/assets\/[\w@./-]+\.(?:png|jpe?g|gif|webp|svg|ttf|otf)/g,
  )) {
    count++;
    if (!existsSync(join(dist, address))) missing.add(`${address} (in ${relative(dist, f)})`);
  }
const left = readdirSync(dist, { recursive: true }).filter((f) => f.split(/[\\/]/).includes('node_modules'));
if (missing.size || left.length) {
  console.error(['Pictures missing in the web build:', ...missing, ...left].join('\n'));
  process.exit(1);
}
console.log(`web pictures: ${count} addresses checked`);
