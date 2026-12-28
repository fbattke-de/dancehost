// Converts docs/user-guide.html into docs/user-guide.md (plus its pictures in docs/guide-images/),
// so GitHub can show the guide directly. Run by `npm run guide`; commit the results.
// The converter only knows the tags and classes the guide uses; check the output after bigger layout changes.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
const html = readFileSync(join(root, 'docs', 'user-guide.html'), 'utf8');
const imgDir = join(root, 'docs', 'guide-images');
rmSync(imgDir, { recursive: true, force: true });
mkdirSync(imgDir, { recursive: true });

// --- parse into a small tree -------------------------------------------------
const VOID = new Set(['img', 'br', 'meta', 'link', 'hr', 'input']);
function parse(src) {
  const rootNode = { tag: '#root', attrs: {}, children: [] };
  const stack = [rootNode];
  const re = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z0-9]+)((?:\s+[^\s=>]+(?:="[^"]*"|='[^']*')?)*)\s*\/?>|([^<]+)/g;
  let m;
  while ((m = re.exec(src))) {
    const top = stack[stack.length - 1];
    if (m[4] !== undefined) {
      top.children.push({ text: m[4] });
      continue;
    }
    if (!m[2]) continue; // comment
    const tag = m[2].toLowerCase();
    if (m[1]) {
      // closing tag
      for (let i = stack.length - 1; i > 0; i--)
        if (stack[i].tag === tag) {
          stack.length = i;
          break;
        }
      continue;
    }
    const attrs = {};
    for (const a of (m[3] || '').matchAll(/([^\s=]+)(?:="([^"]*)"|='([^']*)')?/g)) attrs[a[1]] = a[2] ?? a[3] ?? '';
    const node = { tag, attrs, children: [] };
    top.children.push(node);
    if (!VOID.has(tag)) stack.push(node);
  }
  return rootNode;
}

const ENT = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  middot: '·',
  times: '×',
  rarr: '→',
  larr: '←',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  rsaquo: '›',
};
const decode = (s) =>
  s.replace(/&(#x?[0-9a-fA-F]+|[a-z]+);/g, (all, e) =>
    e[0] === '#'
      ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10))
      : (ENT[e] ?? all),
  );
const cls = (n) => (n.attrs?.class || '').split(/\s+/);

// --- render ------------------------------------------------------------------
let imgCount = 0;
function image(n) {
  const src = n.attrs.src || '';
  const alt = decode(n.attrs.alt || '');
  const d = src.match(/^data:image\/([a-z+]+);base64,(.*)$/);
  if (!d) return `<img src="${src}" alt="${alt}" width="240">`;
  const name = `${String(++imgCount).padStart(2, '0')}.${d[1] === 'jpeg' ? 'jpg' : d[1]}`;
  writeFileSync(join(imgDir, name), Buffer.from(d[2], 'base64'));
  return `<img src="guide-images/${name}" alt="${alt.replace(/"/g, '&quot;')}" width="240">`;
}

function inline(nodes) {
  let out = '';
  for (const n of nodes) {
    if (n.text !== undefined) {
      out += decode(n.text).replace(/\s+/g, ' ');
      continue;
    }
    const inner = () => inline(n.children);
    switch (n.tag) {
      case 'b':
      case 'strong':
        out += `**${inner().trim()}**`;
        break;
      case 'i':
      case 'em':
        out += `*${inner().trim()}*`;
        break;
      case 'code':
        out += '`' + inner() + '`';
        break;
      case 'a':
        out += `[${inner().trim()}](${n.attrs.href})`;
        break;
      case 'br':
        out += '  \n';
        break;
      case 'img':
        out += image(n);
        break;
      case 'span':
        out += cls(n).includes('k') ? '`' + inner().trim() + '`' : inner();
        break;
      default:
        out += inner();
    }
  }
  return out;
}

const BLOCK = new Set([
  'p',
  'div',
  'section',
  'header',
  'main',
  'footer',
  'nav',
  'ul',
  'ol',
  'li',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);
const isBlock = (n) => n.tag && BLOCK.has(n.tag);

function list(n, indent) {
  const ordered = n.tag === 'ol';
  const uris = cls(n).includes('uris'); // <li><code>value</code><span>what it is for</span></li>
  let i = 0;
  const items = [];
  for (const li of n.children.filter((c) => c.tag === 'li')) {
    const marker = ordered ? `${++i}. ` : '- ';
    const pad = ' '.repeat(indent + marker.length);
    // A list item: inline text, nested lists indented below it, and text after a nested list
    // as an indented paragraph.
    const parts = [''];
    for (const c of li.children) {
      if (c.tag === 'ul' || c.tag === 'ol') parts.push({ list: list(c, indent + marker.length) }, '');
      else if (uris && c.tag === 'span') parts[parts.length - 1] += ' — ' + inline([c]).trim();
      else if (isBlock(c)) parts[parts.length - 1] += ' ' + inline(c.children);
      else parts[parts.length - 1] += inline([c]);
    }
    let item = ' '.repeat(indent) + marker + anchor(li) + parts[0].trim();
    for (const part of parts.slice(1)) {
      if (part.list) item += '\n' + part.list;
      else if (part.trim()) item += '\n\n' + pad + part.trim();
    }
    items.push(item);
  }
  return items.join('\n');
}

/** A link target for an element with an id (GitHub makes none for list items and paragraphs). */
const anchor = (n) => (n.attrs?.id ? `<a id="${n.attrs.id}"></a>` : '');

function blocks(nodes) {
  const out = [];
  let buf = [];
  const flush = () => {
    const t = inline(buf).trim();
    if (t) out.push(t);
    buf = [];
  };
  for (const n of nodes) {
    if (!isBlock(n)) {
      if (n.tag === 'img') {
        flush();
        out.push(image(n));
      } else buf.push(n);
      continue;
    }
    flush();
    const c = cls(n);
    switch (n.tag) {
      case 'h1':
        out.push(`# ${inline(n.children).trim()}`);
        break;
      case 'h2':
        out.push(`## ${inline(n.children).trim()}`);
        break;
      case 'h3':
        if (n.attrs.id) out.push(anchor(n));
        out.push(`### ${inline(n.children).trim()}`);
        break;
      case 'h4':
      case 'h5':
      case 'h6':
        out.push(`#### ${inline(n.children).trim()}`);
        break;
      case 'p':
        out.push(anchor(n) + inline(n.children).trim());
        break;
      case 'ul':
      case 'ol':
        out.push(list(n, 0));
        break;
      case 'nav':
        out.push(
          n.children
            .flatMap((x) => x.children || [])
            .filter((a) => a.tag === 'a')
            .map((a) => `[${inline(a.children).trim()}](${a.attrs.href})`)
            .join(' · '),
        );
        break;
      case 'section':
        if (n.attrs.id) out.push(`<a id="${n.attrs.id}"></a>`);
        out.push(...blocks(n.children));
        break;
      case 'footer':
        out.push('---', ...blocks(n.children).map((t) => `*${t}*`));
        break;
      case 'div':
        if (c.includes('step')) out.push(`*${inline(n.children).trim()}*`);
        else if (c.includes('tip'))
          out.push(
            blocks(n.children)
              .join('\n\n')
              .split('\n')
              .map((l) => `> ${l}`.trimEnd())
              .join('\n'),
          );
        else if (c.includes('shots') || c.includes('pair')) {
          const imgs = n.children.filter((x) => x.tag === 'img').map(image);
          if (imgs.length) out.push(`<p>\n${imgs.join('\n')}\n</p>`);
        } else out.push(...blocks(n.children));
        break;
      default:
        out.push(...blocks(n.children));
    }
  }
  flush();
  return out.filter((b) => b !== '');
}

const tree = parse(html);
const body = (function find(n) {
  if (n.tag === 'body') return n;
  for (const c of n.children || []) {
    const f = find(c);
    if (f) return f;
  }
})(tree);
const md =
  [
    '<!-- Generated by scripts/gen-guide-md.mjs from docs/user-guide.html. Do not edit; change the HTML and run npm run guide. -->',
    ...blocks(body.children),
  ].join('\n\n') + '\n';
writeFileSync(join(root, 'docs', 'user-guide.md'), md);
console.log(`docs/user-guide.md written (${imgCount} pictures)`);
