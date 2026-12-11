// Offline checks of the local file rules (no network). Usage: node test/files.test.mjs
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkFile, expandPaths, pdfPages, looksScanned } from '../lib/files.js';
let pass = 0, fail = 0;
const ok = (n, c, i = '') => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${n}${i ? '  — ' + i : ''}`); };
const d = await mkdtemp(join(tmpdir(), 'fsmcp-'));
const put = async (name, bytes) => { const p = join(d, name); await writeFile(p, bytes); return p; };
const MB = 1048576;
const cases = [
  ['notes.pdf', Buffer.from('%PDF-1.4 tiny'), 'ready'], ['notes.txt', 'hello', 'ready'], ['notes.md', '# hi', 'ready'],
  ['board.JPG', Buffer.alloc(100, 1), 'ready'], ['board.webp', Buffer.alloc(100, 1), 'ready'],
  ['slides.pptx', 'PK', 'export_to_pdf'], ['slides.ppt', 'x', 'export_to_pdf'], ['talk.key', 'x', 'export_to_pdf'], ['essay.docx', 'PK', 'export_to_pdf'], ['essay.pages', 'x', 'export_to_pdf'],
  ['IMG_1.HEIC', Buffer.alloc(100, 1), 'unsupported'], ['anim.gif', 'GIF8', 'unsupported'], ['data.csv', 'a,b', 'unsupported'], ['noext', 'x', 'unsupported'],
  ['empty.pdf', '', 'empty'], ['big.png', Buffer.alloc(5 * MB + 1, 1), 'too_large'], ['huge.pdf', Buffer.alloc(25 * MB + 1, 32), 'too_large'],
];
for (const [name, bytes, want] of cases) { const r = await checkFile(await put(name, bytes)); ok(`${name}: ${want}`, r.status === want, `${r.status} ${r.tell || ''}`.slice(0, 120)); }
ok('missing file: not_found', (await checkFile(join(d, 'nope.pdf'))).status === 'not_found');
ok('pptx tells the student how to export', /File > Export > PDF/.test((await checkFile(join(d, 'slides.pptx'))).tell));
ok('HEIC says save as JPG', /JPG/.test((await checkFile(join(d, 'IMG_1.HEIC'))).tell));
await mkdir(join(d, 'sub', 'deeper', 'deepest'), { recursive: true });
await writeFile(join(d, 'sub', 'a.pdf'), 'x'); await writeFile(join(d, 'sub', '.hidden.pdf'), 'x'); await writeFile(join(d, 'sub', 'deeper', 'b.txt'), 'x'); await writeFile(join(d, 'sub', 'deeper', 'deepest', 'c.txt'), 'x');
const ex = await expandPaths([join(d, 'sub')]);
ok('folders: two levels, hidden files skipped', ex.length === 2 && ex.some((p) => p.endsWith('a.pdf')) && ex.some((p) => p.endsWith('b.txt')), ex.map((p) => p.slice(d.length)).join(' '));
ok('looksScanned', looksScanned(['', ' ', 'ab']) && !looksScanned(['x'.repeat(200)]));
const sample = process.argv[2];
if (sample) { const { readFile } = await import('node:fs/promises'); const r = await pdfPages(await readFile(sample)); ok(`pdfPages(${sample.split('/').pop()}): ${r.total} pages, text on page 1`, r.total > 0 && r.texts[0].length > 0); }
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
