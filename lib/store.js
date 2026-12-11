// The keys this computer holds for its FinalSprint projects. A key can upload files to one project until the student opens it
// in the browser; after that it can only read the status. Kept in ~/.finalsprint-mcp/projects.json, readable by this user only.
// Keys are never printed in tool results.
import { mkdir, readFile, writeFile, rename, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';

const DIR = process.env.FINALSPRINT_MCP_HOME || join(homedir(), '.finalsprint-mcp');
const FILE = join(DIR, 'projects.json');
export async function load() {
  try { const j = JSON.parse(await readFile(FILE, 'utf8')); return j && typeof j.projects === 'object' ? j : { projects: {} }; } catch { return { projects: {} }; }
}
export async function save(id, rec) {
  const j = await load();
  j.projects[id] = { ...(j.projects[id] || {}), ...rec };
  await mkdir(DIR, { recursive: true, mode: 0o700 });
  const tmp = FILE + '.tmp';
  await writeFile(tmp, JSON.stringify(j, null, 2), { mode: 0o600 });
  await rename(tmp, FILE); await chmod(FILE, 0o600);
}
export async function get(id) { return (await load()).projects[id] || null; }
export const storePath = FILE;
