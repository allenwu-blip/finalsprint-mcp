// Local checks that mirror the FinalSprint website's upload rules, so a file the site would refuse never leaves the computer.
// The site's rules (checked 2026-12-11): PDF, TXT, MD, PNG, JPG, WEBP; 25 MB a file, images 5 MB, 20 files a course;
// PowerPoint, Keynote and Word must be exported to PDF first; PDFs are read on the student's device (here) and sent as text.
import { stat, readdir, readFile } from 'node:fs/promises';
import { basename, extname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { getDocumentProxy } from 'unpdf';

export const LIMITS = { maxFileMB: 25, maxImageMB: 5, maxFiles: 20, maxPdfPages: 400, pageChars: 9000 };
export const READY = { pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp' };
const EXPORT = { ppt: 'PowerPoint', pptx: 'PowerPoint', pps: 'PowerPoint', ppsx: 'PowerPoint', key: 'Keynote', doc: 'Word', docx: 'Word', pages: 'Pages', odp: 'Impress', odt: 'Writer', rtf: 'the word processor' };
const CONVERT = {
  heic: 'Open it in Photos or Preview and export it as JPG.', heif: 'Open it in Photos or Preview and export it as JPG.',
  gif: 'Save it as PNG.', tif: 'Save it as PNG or JPG.', tiff: 'Save it as PNG or JPG.', bmp: 'Save it as PNG.',
  markdown: 'Rename it to end in .md.', csv: 'Save it as PDF or TXT.', xlsx: 'Export it to PDF.', xls: 'Export it to PDF.',
  zip: 'Unzip it and check the files inside.', html: 'Print it to PDF from the browser.', htm: 'Print it to PDF from the browser.',
};
const MB = 1048576;
export const expand = (p) => resolve(String(p || '').replace(/^~(?=$|\/)/, homedir()));

// One file: what the site would do with it, and what to tell the student when it is not ready.
export async function checkFile(p) {
  const path = expand(p), name = basename(path), ext = extname(name).slice(1).toLowerCase();
  let st;
  try { st = await stat(path); } catch { return { path, name, status: 'not_found', tell: `No file at this path. Ask the student for the right path.` }; }
  if (!st.isFile()) return { path, name, status: 'not_a_file', tell: 'This is not a file.' };
  const size = st.size, sizeMB = +(size / MB).toFixed(2), base = { path, name, ext, sizeMB };
  if (!size) return { ...base, status: 'empty', tell: 'The file is empty.' };
  if (EXPORT[ext]) return { ...base, status: 'export_to_pdf', tell: `${EXPORT[ext]} files can't be uploaded. Ask the student to export it to PDF (in ${EXPORT[ext]}: File > Export > PDF, or File > Save As > PDF) and give you the PDF.` };
  if (!READY[ext]) return { ...base, status: 'unsupported', tell: CONVERT[ext] ? `Not accepted as .${ext}. ${CONVERT[ext]}` : `.${ext || '(no extension)'} files are not accepted. Accepted: PDF, TXT, MD, PNG, JPG, WEBP.` };
  const image = ['png', 'jpg', 'jpeg', 'webp'].includes(ext);
  if (size > LIMITS.maxFileMB * MB) return { ...base, status: 'too_large', tell: `Over ${LIMITS.maxFileMB} MB. Ask the student to split it into smaller PDFs (for example by chapter).` };
  if (image && size > LIMITS.maxImageMB * MB) return { ...base, status: 'too_large', tell: `Images can be up to ${LIMITS.maxImageMB} MB. Ask the student for a smaller export (JPG, lower resolution).` };
  return { ...base, status: 'ready', kind: ext === 'pdf' ? 'pdf' : image ? 'image' : 'text', tell: '' };
}

// Paths may be folders: their files (two levels down, hidden files skipped, at most 100) are checked one by one.
export async function expandPaths(paths) {
  const out = [];
  const walk = async (dir, depth) => {
    let ents = [];
    try { ents = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of ents.sort((a, b) => a.name.localeCompare(b.name))) {
      if (out.length >= 100 || e.name.startsWith('.')) continue;
      const f = join(dir, e.name);
      if (e.isDirectory()) { if (depth < 2) await walk(f, depth + 1); } else if (e.isFile()) out.push(f);
    }
  };
  for (const p of paths) {
    const path = expand(p);
    let st = null; try { st = await stat(path); } catch { /* reported by checkFile */ }
    if (st?.isDirectory()) await walk(path, 1); else out.push(path);
    if (out.length >= 100) break;
  }
  return [...new Set(out)];
}

// The text of each page, as the website's pdf.js reader sends it (same join), up to 400 pages.
export async function pdfPages(buf, max = LIMITS.maxPdfPages) {
  const pdf = await getDocumentProxy(new Uint8Array(buf));   // a copy: buf stays whole for the upload
  const total = pdf.numPages, n = Math.min(total, max), texts = [];
  for (let i = 1; i <= n; i++) {
    const tc = await (await pdf.getPage(i)).getTextContent();
    texts.push(tc.items.map((it) => (it.str || '') + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+\n/g, '\n').trim().slice(0, LIMITS.pageChars));
  }
  try { await pdf.destroy(); } catch { /* best effort */ }
  return { total, texts };
}
export const looksScanned = (texts) => texts.join('').replace(/\s/g, '').length < 40 * Math.max(1, texts.length);
export { readFile };
