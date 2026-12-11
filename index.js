#!/usr/bin/env node
// FinalSprint MCP server (stdio). Sets up a FinalSprint exam review course from the student's own files and returns one link
// the student opens in the browser. It never runs the AI on the server and never spends the student's money: the free preview
// starts in the browser, where the student can see it.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { checkFile, expandPaths, pdfPages, looksScanned, readFile, READY, LIMITS } from './lib/files.js';
import * as store from './lib/store.js';

const VERSION = '0.1.0';
const BASE = (process.env.FINALSPRINT_BASE_URL || 'https://finalsprint.pages.dev').replace(/\/+$/, '');
const WEB = `${BASE}/app`;
const UA = `finalsprint-mcp/${VERSION}`;

const BUTTONS = `Button names, by the page's language: English: "Open my course", then "Draft my outline", then "Looks right, continue" (this starts the free preview). Chinese: 「打开我的课程」「生成我的大纲」「没问题，继续」. Japanese, Korean and Spanish pages: the first button is in English; then アウトラインを作る / これでよいので続ける, 내 개요 만들기 / 좋아요, 계속, Crear mi esquema / Se ve bien, continuar. If the browser is signed in to a paid FinalSprint account, the first button reads "Add to my account" (Chinese 「加进我的账号」) instead of "Open my course".`;
const INSTRUCTIONS = `FinalSprint (${BASE}) turns a student's own course files (lecture slides saved as PDF, notes, past exams, photos of the board) into a review website for ONE final exam: short lessons, about 40 practice questions per unit, a predicted final taken as a timed mock exam, flashcards, a cheat sheet and a day-by-day plan up to the exam date. The free preview (the outline of the whole course plus all of unit 1) costs nothing and needs no card.

These tools only set the course up and upload the files. They never start the AI on the server and never pay for anything. The student opens one link in their own browser and FinalSprint builds the preview there (about 3 to 5 minutes).

WHEN TO USE: the student is preparing for a specific exam, has course files on this computer, and wants (or agrees to) a review site, study plan or practice questions made from them.
WHEN NOT TO USE: no course files (help in the chat instead); one quick question about a concept; an exam, quiz or graded assignment that is happening right now (do not help with that); the student has not agreed to send their files to a website. Uploading sends files to FinalSprint's server, where they are deleted after 30 days. Say so before you upload.

THE JOB, IN ORDER
1. Ask what you do not know yet, in one short message, in the student's language: the exam date (and time, if known), the language the lessons should be in, and which files or folder. Also ask this question in the student's language: "Do you have the right to upload these files for your own study? (For example, slides and notes from your own course.)" Only the student's own clear "yes" counts. Never answer it for them and never assume it from the request.
2. finalsprint_check_files on everything the student named (folders are fine). Nothing is uploaded by this step. Tell the student plainly which files need something from them (for example: PowerPoint, Keynote and Word files must be exported to PDF by the student; HEIC photos saved as JPG; very large PDFs split). If no file is ready, stop and wait for the student. Do not create a project.
3. finalsprint_create_project, once for this exam. One project is one course and one exam. Each network can make only 5 a day, so never make extra projects to "try again".
4. finalsprint_upload_file once for each file that check_files marked ready, with student_confirmed_rights: true only after the student's yes from step 1. If a file fails, tell the student why and go on with the others.
5. finalsprint_get_claim_link. Give the student the link exactly as returned, and say what happens next: open it in a browser on a computer, press "Open my course", then "Draft my outline", check the outline, then "Looks right, continue" to get the free preview. Use the button names in the language the student will see (the tool result lists them).
6. Later, if the student asks how it is going, finalsprint_project_status.

ALWAYS
- Never open, fetch or press the claim link yourself. It is the student's. Whoever presses its button gets the course.
- Talk to the student in their language. Keep it short: what you did, the link, what to do next.
- Do not promise grades or that the predicted questions will be on the exam. The predicted final is a guess from the student's files.
- Prices, if asked: preview free; one course $6.99 once; Finals Pass $12.99 once for up to 3 courses; nothing renews. Paying happens on the website, never here.
- Answer keys, if asked: multiple-choice, true/false and fill-in answers are checked by a second AI model; short-answer and code questions are not checked that way.`;

// ---------- HTTP ----------
let REF = 'mcp';
async function api(method, path, { key, json, form, timeoutMs = 180000 } = {}) {
  const headers = { 'user-agent': UA, accept: 'application/json', 'x-fs-ref': REF };
  if (key) headers.authorization = `Bearer ${key}`;
  let body;
  if (json) { headers['content-type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) body = form;
  let r;
  try { r = await fetch(BASE + path, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) }); }
  catch (e) { return { status: 0, data: { error: 'network', message: `Could not reach FinalSprint (${e?.name === 'TimeoutError' ? 'timed out' : e?.message || e}). Check the internet connection and try again.` } }; }
  let data = null; try { data = await r.json(); } catch { data = { error: 'bad_response', message: `FinalSprint answered with HTTP ${r.status} and no JSON.` }; }
  return { status: r.status, data: data || {} };
}
const notLive = (r) => r.status === 404 && r.data?.error === 'not_found';
const NOT_LIVE = `This part of FinalSprint is not live yet on ${BASE} (the server answered 404). Nothing was uploaded. The student can do the same thing on the website: ${WEB} (pick the exam date, upload the same files, get the free preview).`;

const text = (s) => ({ content: [{ type: 'text', text: s }] });
const err = (s) => ({ content: [{ type: 'text', text: s }], isError: true });
async function keyFor(id) {
  const rec = await store.get(id);
  if (!rec) return { error: err(`No key for project "${id}" on this computer. Projects made here: call finalsprint_project_status with no project_id to list them. If it was made elsewhere, the student can open it with the link they were given, or start on the website: ${WEB}`) };
  if (rec.base !== BASE) return { error: err(`Project "${id}" was made on ${rec.base}, but this server is set to ${BASE}.`) };
  return { rec };
}

// ---------- server ----------
const server = new McpServer({ name: 'finalsprint', version: VERSION }, { instructions: INSTRUCTIONS });
server.server.oninitialized = () => {
  // Where projects come from, for the site's own stats: mcp_<client>, e.g. mcp_claude-code. Letters, digits, - and _ only, 24 at most.
  const n = String(server.server.getClientVersion()?.name || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  REF = ('mcp' + (n ? '_' + n : '')).slice(0, 24).replace(/[-_]+$/, '');
};

server.registerTool('finalsprint_check_files', {
  title: 'Check course files (nothing is uploaded)',
  description: `Check the student's course files on this computer against FinalSprint's upload rules. Nothing leaves the computer.

Use it FIRST, before finalsprint_create_project, on every file or folder the student named. Folders are opened two levels deep (hidden files skipped, 100 files at most).
Do not use it for files that are not course material for this exam.

Rules it applies (the same as the website): PDF, TXT, MD, PNG, JPG, WEBP are accepted. 25 MB per file, images 5 MB, ${LIMITS.maxFiles} files per course. PowerPoint (.ppt/.pptx), Keynote (.key), Word (.doc/.docx) and Pages files are NOT accepted: the student must export them to PDF first. HEIC photos must be saved as JPG.

Each file comes back with a status:
- ready: can be uploaded with finalsprint_upload_file.
- export_to_pdf, unsupported, too_large, empty: cannot be uploaded. The "tell" line says what the student should do. Pass that on in plain words; do not try to upload it anyway, and do not rename a file to get around the check.
- not_found, not_a_file: the path is wrong. Ask the student.

Good result: you tell the student, in one short list, which files are ready and exactly what to do with each one that is not. If none is ready, stop and wait for the student. Do not create a project with zero files.`,
  inputSchema: { paths: z.array(z.string().min(1)).min(1).max(100).describe('Absolute paths of files or folders on this computer (~ is fine).') },
  annotations: { readOnlyHint: true, openWorldHint: false },
}, async ({ paths }) => {
  const files = await expandPaths(paths);
  if (!files.length) return err('No files found at those paths. Ask the student where the course files are.');
  const res = [];
  for (const f of files) res.push(await checkFile(f));
  const ready = res.filter((r) => r.status === 'ready');
  const lines = res.map((r) => `- ${r.name}${r.sizeMB != null ? ` (${r.sizeMB} MB)` : ''}: ${r.status}${r.tell ? `. ${r.tell}` : ''}\n  ${r.path}`);
  const over = ready.length > LIMITS.maxFiles ? `\nMore than ${LIMITS.maxFiles} files are ready; a course takes ${LIMITS.maxFiles}. Ask the student which ones matter most (slides and past exams first).` : '';
  return text(`${ready.length} of ${res.length} file(s) ready to upload.${over}\n${lines.join('\n')}${ready.length ? '' : '\n\nNothing is ready. Do not create a project yet; tell the student what to do with each file.'}`);
});

server.registerTool('finalsprint_create_project', {
  title: 'Create a FinalSprint course for one exam',
  description: `Create one FinalSprint course (project) for ONE exam. It does not use AI or cost anything; it only stores the exam date and language and gives back a project_id for the uploads.

Use it once per exam, after finalsprint_check_files found at least one ready file and after you asked the student the rights question.
Do NOT use it: before checking the files; a second time for the same course (to add files, call finalsprint_upload_file with the same project_id; for a fresh link, call finalsprint_get_claim_link); for several courses in one project (make one project per exam).
Each network can make only 5 projects a day. If you get the daily limit, tell the student and give them the website instead: ${WEB}

Inputs: exam_date as YYYY-MM-DD (today or later), exam_time as HH:MM in 24 hours if the student knows it, language for the lessons (for example "English", "Chinese (中文)", "Bilingual English + Chinese", "Korean (한국어)", "Japanese (日本語)", "Spanish (Español)"; another language name works too). Ask the student for the date; never guess it.
The course name is optional: FinalSprint names the course from the files when it drafts the outline.`,
  inputSchema: {
    exam_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe('Exam date, YYYY-MM-DD, as the student said it.'),
    exam_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional().describe('Exam start time, HH:MM 24-hour, if known.'),
    language: z.string().min(2).max(40).optional().describe('Language for the lessons. Default English.'),
    course_name: z.string().max(80).optional().describe('Optional course name as the student calls it.'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ exam_date, exam_time, language, course_name }) => {
  const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const d = new Date(exam_date + 'T12:00:00');
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== exam_date) return err(`"${exam_date}" is not a real date. Ask the student for the exam date.`);
  if (exam_date < today) return err(`${exam_date} is in the past (today is ${today}). Ask the student for the exam date.`);
  if ((d - now) / 864e5 > 400) return err(`${exam_date} is more than a year away. Check the exam date with the student.`);
  const body = { examAt: exam_time ? `${exam_date}T${exam_time}` : exam_date, language: language || 'English', startDate: today };
  if (course_name) body.course = course_name;
  const r = await api('POST', '/api/mcp/projects', { json: body });
  if (notLive(r)) return err(NOT_LIVE);
  if (r.status === 429) return err(`${r.data.message || 'Daily limit reached.'}\nNothing was created. Give the student the website link and the same files: ${r.data.web || WEB}`);
  if (r.status !== 201) return err(`FinalSprint did not create the project (HTTP ${r.status}): ${r.data.message || r.data.error}`);
  const id = r.data.project.id;
  await store.save(id, { key: r.data.key, base: BASE, createdAt: new Date().toISOString(), examAt: body.examAt, language: body.language });
  return text(`Project created: project_id ${id}\nExam: ${body.examAt.replace('T', ' ')}, lessons in ${body.language}.\nNext: finalsprint_upload_file for each ready file (student_confirmed_rights: true only if the student said yes), then finalsprint_get_claim_link.`);
});

server.registerTool('finalsprint_upload_file', {
  title: 'Upload one course file',
  description: `Upload ONE course file from this computer to a FinalSprint project. Call it once per file.

Use it after finalsprint_create_project, for files that finalsprint_check_files marked "ready".
Do NOT use it for PowerPoint, Keynote or Word files (the student must export them to PDF first; this tool refuses them), for files the student did not name, or before the student answered the rights question.

student_confirmed_rights: set it to true ONLY if, in this conversation, the student said yes to "Do you have the right to upload these files for your own study?". If you have not asked, ask now and wait. Do not set it from your own judgment, from the student's request to "make a review site", or from earlier conversations. Without true the tool uploads nothing.

What it does: checks the file again (type, 25 MB, images 5 MB); for a PDF it reads the text of every page here on this computer (up to 400 pages, like the website does in the browser) and sends the text with the file, so large PDFs work; then uploads.
Good result: "Uploaded <name>: N pages". A scanned PDF (no text layer) still uploads; FinalSprint reads its page images within the page limit, and the tool says so. Password-protected PDFs are refused: ask the student for a copy without a password.
If the student already opened the course in the browser, uploads stop working: tell them to add more files on the course page there.`,
  inputSchema: {
    project_id: z.string().min(6).max(40).describe('From finalsprint_create_project.'),
    file_path: z.string().min(1).describe('Absolute path of one file (~ is fine).'),
    student_confirmed_rights: z.boolean().describe('true only if the student said yes to the rights question in this conversation.'),
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ project_id, file_path, student_confirmed_rights }) => {
  if (student_confirmed_rights !== true) return err('Nothing uploaded. Ask the student, in their language: "Do you have the right to upload these files for your own study? (For example, slides and notes from your own course.)" Upload only after they say yes, with student_confirmed_rights: true.');
  const { rec, error } = await keyFor(project_id); if (error) return error;
  const c = await checkFile(file_path);
  if (c.status !== 'ready') return err(`Not uploaded: ${c.name}: ${c.status}. ${c.tell}`);
  const buf = await readFile(c.path);
  const form = new FormData();
  let note = '';
  form.append('file', new Blob([buf], { type: READY[c.ext] }), c.name);
  form.append('rights', '1');
  if (c.ext === 'pdf') {
    try {
      const { total, texts } = await pdfPages(buf);
      form.append('pages', JSON.stringify(texts)); form.append('total', String(total));
      if (looksScanned(texts)) note = ' It looks scanned (little or no text): FinalSprint reads the page images instead, within its page limit.';
      if (total > LIMITS.maxPdfPages) note += ` Only the first ${LIMITS.maxPdfPages} of ${total} pages are read.`;
    } catch (e) {
      if (e?.name === 'PasswordException') return err(`Not uploaded: ${c.name} is password-protected. Ask the student for a copy without a password (open it and print or export to PDF).`);
      if (buf.length > 1.5 * 1048576) return err(`Not uploaded: could not read the text of ${c.name} (${e?.message || e}). Ask the student to re-save it as PDF (Print > Save as PDF) or split it, or upload it on the website: ${WEB}`);
      // small PDF: the server reads it itself
    }
  }
  const r = await api('POST', `/api/mcp/projects/${encodeURIComponent(project_id)}/files`, { key: rec.key, form });
  if (notLive(r)) return err(NOT_LIVE);
  if (r.status === 201) {
    const f = r.data.file;
    return text(`Uploaded ${f.name}: ${f.kind === 'image' ? 'image' : `${f.pages} page(s)`}.${note}`);
  }
  const why = { claimed: 'The student already opened this course in the browser; add more files on the course page there.', export_to_pdf: 'Export it to PDF first.', too_many_files: `A course takes ${LIMITS.maxFiles} files at most.` }[r.data.error] || '';
  return err(`Not uploaded: ${c.name} (HTTP ${r.status}, ${r.data.error}). ${r.data.message || ''} ${why}`.trim());
});

server.registerTool('finalsprint_get_claim_link', {
  title: 'Get the link the student opens',
  description: `Get the one link the student opens in their browser to take over the course. Call it after the uploads.

The link works once and for ${24} hours. Opening it only shows a page; the course moves into the student's browser when they press "Open my course" there. After that this computer's key can no longer upload, only read the status.
Asking again before the student opened it gives a new link and the old one stops working. Use that if the student lost the link or it expired. Do not create a new project for that.

Never open, fetch or press the link yourself, and do not shorten or change it.
Good result: you give the student the link exactly as returned and say, in their language: open it on a computer; press "Open my course"; press "Draft my outline" and check it; press "Looks right, continue" for the free preview (about 3 to 5 minutes, free, no card). Quote the button names as the student will see them (the result lists them for each page language). If that browser is signed in to a paid FinalSprint account, the first button reads "Add to my account" and the course goes into that account, so their plan covers it (a small button below puts it in a new free account instead). If it is signed in to a free account, that account is kept and they can switch back on the page it shows.`,
  inputSchema: { project_id: z.string().min(6).max(40).describe('From finalsprint_create_project.') },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
}, async ({ project_id }) => {
  const { rec, error } = await keyFor(project_id); if (error) return error;
  const r = await api('POST', `/api/mcp/projects/${encodeURIComponent(project_id)}/claim`, { key: rec.key });
  if (notLive(r)) return err(NOT_LIVE);
  if (r.status === 409 && r.data.error === 'no_files') return err('No files uploaded yet. Upload at least one ready file with finalsprint_upload_file first.');
  if (r.status === 409 && r.data.error === 'claimed') return err('The student already opened this course in the browser, so there is no new link. They find it in that browser at ' + WEB + ', or with the private link shown on the course page.');
  if (r.status !== 201) return err(`No link (HTTP ${r.status}): ${r.data.message || r.data.error}`);
  const exp = new Date(r.data.expiresAt);
  return text(`Claim link for the student (works once, until ${exp.toISOString().slice(0, 16).replace('T', ' ')} UTC):\n${r.data.claimUrl}\n\n${r.data.files} file(s) in the course. Tell the student: open it in a browser on a computer, press "Open my course", then "Draft my outline", check the outline, then "Looks right, continue" for the free preview (about 3 to 5 minutes, free, no card).\n${BUTTONS}`);
});

server.registerTool('finalsprint_project_status', {
  title: 'Course status',
  description: `Read where a FinalSprint course stands: its files, whether the student has opened the claim link, whether the outline and the free preview exist. Read-only.

Use it when the student asks how it is going, or before making a new link (to see if they already opened it). With no project_id it lists the projects made on this computer.
stage: setup (files only) → outline → preview → building → full. claimLink: none, active, expired or used (used = the student opened it).`,
  inputSchema: { project_id: z.string().min(6).max(40).optional().describe('From finalsprint_create_project. Leave out to list projects made on this computer.') },
  annotations: { readOnlyHint: true, openWorldHint: true },
}, async ({ project_id }) => {
  if (!project_id) {
    const all = Object.entries((await store.load()).projects).filter(([, v]) => v.base === BASE);
    if (!all.length) return text('No FinalSprint projects were made on this computer yet.');
    return text(all.map(([id, v]) => `- ${id}: exam ${String(v.examAt || '').replace('T', ' ')}, ${v.language || ''}, made ${v.createdAt?.slice(0, 10)}`).join('\n'));
  }
  const { rec, error } = await keyFor(project_id); if (error) return error;
  const r = await api('GET', `/api/mcp/projects/${encodeURIComponent(project_id)}`, { key: rec.key });
  if (notLive(r)) return err(NOT_LIVE);
  if (r.status !== 200) return err(`No status (HTTP ${r.status}): ${r.data.message || r.data.error}`);
  const d = r.data, p = d.project;
  const files = d.files.map((f) => `  - ${f.name}: ${f.kind === 'image' ? 'image' : `${f.pages} page(s)`}${f.kind === 'pdf_scan' ? ', scanned' : ''}`).join('\n');
  return text(`Project ${p.id}: stage ${p.stage}, exam ${String(p.examAt).replace('T', ' ')}, lessons in ${p.language}.\nOpened by the student: ${d.claimed ? 'yes' : 'no'} (claim link: ${d.claimLink}${d.claimLinkExpiresAt ? `, until ${d.claimLinkExpiresAt.slice(0, 16).replace('T', ' ')} UTC` : ''}). Outline: ${p.hasOutline ? 'yes' : 'not yet'}. Free preview: ${p.hasPreview ? 'ready' : 'not yet'}.\nFiles (${d.files.length}):\n${files || '  (none)'}`);
});

await server.connect(new StdioServerTransport());
