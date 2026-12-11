# FinalSprint MCP server

Let your AI assistant set up an exam review course on
[FinalSprint](https://finalsprint.pages.dev) from your own course files, then
hand you one link to open it.

You tell your assistant the exam date and where your slides are. It checks the
files on your computer, uploads the ones that work, and gives you a link. You
open the link in your browser and FinalSprint makes the free preview there:
the outline of the whole course and all of unit 1, with practice questions.

- **Runs on your computer.** Your AI reads the files you point it at. Nothing
  is sent until it uploads a file you agreed to upload.
- **Never spends money.** The tools don't start the AI on the server and can't
  pay for anything. The preview starts in your browser, where you can see it.
  Paying for a full course (from $6.99, one-time) happens on the website only.
- **Same rules as the website.** PDF, TXT, Markdown, PNG, JPG and WEBP; 25 MB
  a file, images 5 MB, 20 files a course. PowerPoint, Keynote and Word files are
  stopped before upload with the exact menu path to export them as PDF.

I built this and tested it with Claude Code. For Claude Desktop there is a
one-file installer (below). I checked that the bundle starts and lists its
tools, but I haven't done a real install in Claude Desktop yet, so tell me if it
fails. Cursor and other clients that run local (stdio) servers should work too;
not tested yet.

## Install in Claude Desktop

1. Download
   [finalsprint-mcp-0.1.0.mcpb](https://github.com/allenwu-blip/finalsprint-mcp/releases/download/v0.1.0/finalsprint-mcp-0.1.0.mcpb)
   (from the [v0.1.0 release](https://github.com/allenwu-blip/finalsprint-mcp/releases/tag/v0.1.0)).
2. Double-click the file. Claude Desktop opens and asks whether to install
   **FinalSprint**. Confirm the install. It's the same on Mac and Windows.
   If double-clicking doesn't open Claude Desktop, open Claude Desktop's
   **Settings → Extensions → Advanced settings → Install Extension…** and pick
   the file.
3. Check it worked: in **Settings → Extensions**, FinalSprint is in the list.
   If it has an on/off switch, make sure it's on.
4. Start a new chat and ask: "What FinalSprint tools do you have?" Claude
   should name five tools, starting with `finalsprint_check_files`. Then ask
   for a review site (see "Try it" below).

You don't need to install Node.js for this; Claude Desktop runs extensions with
its own built-in Node.js. Only if FinalSprint fails to start: in **Settings →
Extensions → Advanced settings**, turn on **Use built-in Node.js for MCP**, or
install Node.js 20 or newer and restart Claude Desktop.

## Other ways to install

These need Node.js 20 or newer (the Claude Desktop installer above doesn't).
There is no npm package yet; it comes in 0.1.1. Until then these commands
install straight from this GitHub repo.

**Claude Code**

```
claude mcp add finalsprint -- npx -y github:allenwu-blip/finalsprint-mcp
```

**Cursor and other clients** (add to the client's MCP config, for Cursor
`.cursor/mcp.json`; Claude Desktop's `claude_desktop_config.json` takes the same
block if you'd rather not use the installer):

```json
{
  "mcpServers": {
    "finalsprint": {
      "command": "npx",
      "args": ["-y", "github:allenwu-blip/finalsprint-mcp"]
    }
  }
}
```

## Try it

> My stats final is Friday Dec 18 at 9am. Can you turn the lecture slides in
> ~/Downloads/stats into a review site?

Use your own folder (on Windows, something like `C:\Users\you\Downloads\stats`).
Your assistant will check the files, ask whether you have the right to upload
them for your own study, upload them, and reply with a link like
`https://finalsprint.pages.dev/c/…`. Open it, press **Open my course**, then
**Draft my outline**, then **Looks right, continue** for the free preview
(about 3 to 5 minutes, no card).

## Tools

| Tool | What it does | Network |
| --- | --- | --- |
| `finalsprint_check_files` | Checks files and folders against the upload rules and says what to fix. | none |
| `finalsprint_create_project` | Makes one course for one exam (date, time, lesson language). | yes |
| `finalsprint_upload_file` | Uploads one file. PDFs are read here, page by page, and sent with their text. Needs `student_confirmed_rights: true`. | yes |
| `finalsprint_get_claim_link` | The link you open. Works once, for 24 hours. A new one replaces the old. | yes |
| `finalsprint_project_status` | Files, whether you opened it, outline and preview ready. No id: lists courses made on this computer. | yes |

## For AI assistants

The server sends these instructions on connect, and each tool's description
repeats the part it needs. In short:

- **Use it when** a student is preparing for a specific exam, has course files
  on this computer, and wants a review site, study plan or practice questions
  from them. **Don't** when there are no files (help in the chat), for one quick
  question, or for an exam or graded work happening right now.
- **Order:** ask the exam date, the lesson language and the rights question →
  `finalsprint_check_files` → `finalsprint_create_project` (once per exam) →
  `finalsprint_upload_file` for each ready file → `finalsprint_get_claim_link` →
  give the link exactly as returned, with the next steps in the student's language.
- **The rights question** ("Do you have the right to upload these files for
  your own study?") is the student's to answer. Set
  `student_confirmed_rights: true` only after their yes in this conversation.
  Without it the tool uploads nothing.
- **Never open or press the claim link yourself.** Whoever presses its button
  gets the course.
- **Don't** create extra projects to retry (5 a day per network). Ask for a new
  link instead. Don't promise grades; the predicted final is a guess from the
  student's files.
- **Check your work:** after the link, `finalsprint_project_status` should show
  every file you uploaded, `claimed: no`, and the link `active`.

What usually goes wrong, and what the server does about it:

| Mistake | What happens |
| --- | --- |
| Uploading `.pptx`, `.key`, `.docx` | Refused before any upload, with the export menu path for the student. |
| HEIC photos, GIF, CSV | Refused with how to convert (HEIC → JPG). |
| A PDF over 1.5 MB | Works: the text of each page is read locally and sent with the file, as the website does in the browser. |
| Ticking the rights box for the student | Can't be checked by code. The instructions say who answers it; the parameter has no default. |
| Making a project before checking files | Wastes one of the network's 5 a day. The instructions say check first. |
| The student opened the link, then more files come | Uploads stop (the course is theirs now). Add files on the course page. |

## Privacy

- Files you upload are used only to build your review site and are deleted
  from FinalSprint after 30 days.
- The server keeps one key per course in `~/.finalsprint-mcp/projects.json`
  (readable only by you). The key can upload to that course until you open the
  link; after that it can only read the status. Keys are never shown in tool
  results.
- No telemetry. Requests carry a `x-fs-ref: mcp_<your client>` header so the
  site can count how many courses come through AI assistants.

Only upload files you have the right to use for your own study. FinalSprint is
an independent study tool and is not made by or linked to any school or
university.

## Settings

| Variable | Default | Use |
| --- | --- | --- |
| `FINALSPRINT_BASE_URL` | `https://finalsprint.pages.dev` | Point at another FinalSprint server (testing). |
| `FINALSPRINT_MCP_HOME` | `~/.finalsprint-mcp` | Where the course keys are kept. |

If the server answers 404 for the MCP endpoints (an older deployment), the
tools say so and send the student to the website instead.

## Development

```
npm install
npm test                                   # offline file-rule checks
FINALSPRINT_BASE_URL=http://localhost:8788 node test/smoke.mjs small.pdf big.pdf slides.pptx
```

`test/smoke.mjs` drives the server over stdio like an AI client and makes one
real project on the server you point it at.

`scripts/pack-mcpb.sh` builds the Claude Desktop bundle
(`dist/finalsprint-mcp-<version>.mcpb`) with production dependencies only and
prints its SHA-256 for `server.json`.

## License

MIT
