// Serves the web build (dist/) at http://127.0.0.1:8080 on this computer.
// Usage: npm run serve:web   (run npm run build:web first)
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const root = join(import.meta.dirname, 'dist');
const port = Number(process.env.PORT ?? 8080);
const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.ttf': 'font/ttf', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

// The same security headers as on the web host: the indented lines of public/_headers.
const headers = Object.fromEntries(
  (await readFile(join(root, '_headers'), 'utf8').catch(() => ''))
    .split('\n')
    .filter((l) => /^\s+\S/.test(l))
    .map((l) => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]),
);

createServer(async (req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = join(root, path);
  try {
    if (!(await stat(file)).isFile()) throw new Error('dir');
  } catch {
    file = join(root, 'index.html'); // single-page app: every route, e.g. /callback, loads index.html
  }
  try {
    const body = await readFile(file);
    res.writeHead(200, { ...headers, 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404).end('Not found. Run "npm run build:web" first.');
  }
}).listen(port, '127.0.0.1', () => {
  console.log(`DanceHost: http://127.0.0.1:${port}`);
  console.log(`Spotify redirect URI for this: http://127.0.0.1:${port}/callback`);
});
