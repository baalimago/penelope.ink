// The mapping between a meeting as the app holds it and the files a notebook keeps it in. The app
// asks this module where a meeting's files are and which meeting a file belongs to, and names no
// folder of the notebook itself. A layout is data, and a notebook may state its own in LAYOUT_FILE
// at its root; DEFAULT_LAYOUT is the one Penelope files by where it states none.
//
// What a layout asks of a notebook: a meeting is one markdown file, its note, somewhere under one
// folder. Its title is the front matter's `title`, else its first heading, else its file name; its
// date the front matter's `date`, else the start its file name begins with. All else is optional.

export const LAYOUT_FILE = "penelope.md";

export const DEFAULT_LAYOUT = {
  // The folder the meetings' notes are under, at any depth.
  notes: "meetings/summaries",
  // File names under it that are never a meeting, such as an index.
  skip: [],
  // Where a note's transcript is, `{path}` being the note's path under `notes` without `.md`;
  // null in a notebook that keeps no transcripts.
  transcript: "meetings/transcripts/{path}.md",
  // The notebook's own conventions for a new meeting, in words, for the agent that files it.
  filing: "",
};

const quote = (s) => `'${s.replaceAll("'", "'\\''")}'`;
const HOLE = "{path}";

// The transcript template's text before and after `{path}`.
function around(layout) {
  const at = layout.transcript.indexOf(HOLE);
  return [layout.transcript.slice(0, at), layout.transcript.slice(at + HOLE.length)];
}

// The note of the transcript at `path`, or null when `path` is no transcript.
function noteOfTranscript(path, layout) {
  if (!layout.transcript) return null;
  const [before, after] = around(layout);
  if (!path.startsWith(before) || !path.endsWith(after) || path.length <= before.length + after.length) return null;
  return `${layout.notes}/${path.slice(before.length, path.length - after.length)}.md`;
}

// Whether `path`, under the notebook, is a meeting's note.
export function isNote(path, layout = DEFAULT_LAYOUT) {
  return path.startsWith(`${layout.notes}/`) && path.endsWith(".md") &&
    !layout.skip.includes(path.split("/").at(-1)) && noteOfTranscript(path, layout) === null;
}

// The transcript's path of the meeting whose note is `note`, or null where the notebook keeps none.
export function transcriptOf(note, layout = DEFAULT_LAYOUT) {
  if (!layout.transcript || !note.startsWith(`${layout.notes}/`)) return null;
  return layout.transcript.replace(HOLE, note.slice(layout.notes.length + 1).replace(/\.md$/, ""));
}

// The note's path of the meeting whose transcript is `path`; any other path as it is.
export function noteFor(path, layout = DEFAULT_LAYOUT) {
  return noteOfTranscript(path, layout) ?? path;
}

// `path` as a path under the notebook, when it names a meeting's file there: it may be absolute
// (/home/user/notebook/…) or a file:// URL. Null when it names none.
export function notebookPath(path, layout = DEFAULT_LAYOUT) {
  const plain = decodeURI((path ?? "").replace(/^file:\/\//, ""));
  const roots = [`${layout.notes}/`];
  if (layout.transcript) roots.push(around(layout)[0]);
  let found = null;
  for (const root of roots) {
    if (!root) continue;
    const at = plain.startsWith(root) ? 0 : plain.indexOf(`/${root}`) + 1 || -1;
    if (at >= 0 && (found === null || at < found)) found = at;
  }
  return found === null ? null : plain.slice(found);
}

// The meeting a file belongs to, as its note's path under the notebook, or null: `path` is the
// note or the transcript, under the notebook or absolute.
export function noteOf(path, layout = DEFAULT_LAYOUT) {
  const under = notebookPath(path, layout);
  if (!under) return null;
  const note = noteFor(under, layout);
  return isNote(note, layout) ? note : null;
}

// A new meeting's note and transcript (null where none is kept), as the agent is told to name them.
export function filedAs(layout = DEFAULT_LAYOUT) {
  const note = `${layout.notes}/<start>_<slug>.md`;
  return { note, transcript: transcriptOf(note, layout) };
}

// A note's path as an example, for a tool that takes one.
export function notePattern(layout = DEFAULT_LAYOUT) {
  return `${layout.notes}/….md`;
}

// The shell lines, run in the notebook, that print each markdown file under the notes' folder as
// "@@ <path>", its front matter under it and its first heading after "@# " (parseList reads
// them, and leaves out what is no note).
export function listLine(layout = DEFAULT_LAYOUT) {
  return `for f in $(find ${quote(layout.notes)} -name '*.md' 2>/dev/null); do echo "@@ $f"; ` +
    "sed -n '1{/^---$/!q};2,/^---$/p' \"$f\" | head -20; echo \"@# $(grep -m1 '^# ' \"$f\")\"; done";
}

const RELATIVE = /^(?!\/)(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0\n]+$/;

// `stated`, a layout as JSON gave it, checked and tidied: { layout }, or { error } saying what is wrong.
function checked(stated) {
  if (stated === null || typeof stated !== "object" || Array.isArray(stated)) return { error: "its JSON is not an object" };
  const { notes, skip = [], transcript = null, filing = "" } = stated;
  if (typeof notes !== "string" || !RELATIVE.test(notes.replace(/\/+$/, ""))) return { error: '"notes" must be a folder under the notebook' };
  if (!Array.isArray(skip) || skip.some((name) => typeof name !== "string" || name.includes("/"))) return { error: '"skip" must be a list of file names' };
  if (transcript !== null) {
    if (typeof transcript !== "string" || !RELATIVE.test(transcript) || transcript.split(HOLE).length !== 2 || !transcript.endsWith(".md")) {
      return { error: `"transcript" must be null or a path under the notebook that holds ${HOLE} once and ends in .md` };
    }
  }
  if (typeof filing !== "string" || filing.length > 4000) return { error: '"filing" must be text of at most 4000 characters' };
  return { layout: { notes: notes.replace(/\/+$/, ""), skip, transcript, filing: filing.replace(/\s+/g, " ").trim() } };
}

function fromJson(json) {
  try {
    return checked(JSON.parse(json));
  } catch (error) {
    return { error: `its JSON does not parse (${error.message})` };
  }
}

// The layout a notebook states in its LAYOUT_FILE: the first ```json block of `text`. Resolves to
// { layout } or { error } saying what is wrong with it.
export function parseLayout(text) {
  const block = /```json\s*\n([\s\S]*?)\n```/.exec(text ?? "");
  return block ? fromJson(block[1]) : { error: "it holds no ```json block" };
}

// The layout an agent's reply to surveyQuery gives: its JSON object, whatever is said around it.
export function replyLayout(reply) {
  const from = (reply ?? "").indexOf("{");
  const to = (reply ?? "").lastIndexOf("}");
  return from >= 0 && to > from ? fromJson(reply.slice(from, to + 1)) : { error: "the reply holds no JSON object" };
}

// What the agent is asked to learn how a notebook keeps its meetings (replyLayout reads the answer).
export function surveyQuery() {
  return "This is not a recording: record nothing, transcribe nothing, file no meeting and change no file. " +
    "The app that runs you keeps meeting notes in the slivingdoc notebook in the current directory, and must learn how this " +
    "notebook wants them kept. Read README.md and index.md at its root, then the README.md and index.md of the folder where " +
    "meeting notes belong, and look at how the meetings already there are named and written. Then reply with one JSON object " +
    "and nothing else, with these keys. " +
    '"notes": the folder, as a path under the notebook, that every meeting\'s note is under, at any depth. ' +
    '"skip": the file names under it that are never a meeting, such as index.md and README.md. ' +
    `"transcript": where a meeting's word-for-word transcript goes, as a path under the notebook that holds ${HOLE} once and ends ` +
    `in .md, ${HOLE} standing for the note's path under "notes" without its .md; where the notebook gives transcripts no place of ` +
    `their own, keep them in a transcripts folder under "notes" (<notes>/transcripts/${HOLE}.md); null only where its conventions ` +
    "rule transcripts out. " +
    '"filing": a few plain sentences for the agent that files a new meeting there: which folder under "notes" it goes in, the ' +
    "form of its file name, how the note is written, and what else the conventions ask for, such as a link line in an index.md. " +
    "A notebook that states no convention for meetings gets " +
    `${JSON.stringify({ notes: DEFAULT_LAYOUT.notes, skip: [], transcript: DEFAULT_LAYOUT.transcript, filing: "" })}.`;
}

// LAYOUT_FILE's text for `layout`: a few words for whoever opens it, and the block parseLayout reads.
export function layoutFile(layout) {
  return "# Penelope\n\n" +
    "How Penelope, the meeting notebook app, keeps meetings in this notebook. She reads the block below\n" +
    "after each pull; edit it to change where meetings go.\n\n" +
    "- `notes`: the folder the meetings' notes are under, at any depth.\n" +
    "- `skip`: file names under it that are never a meeting.\n" +
    "- `transcript`: where a note's transcript is, `{path}` being the note's path under `notes` without `.md`;\n" +
    "  `null` keeps no transcripts.\n" +
    "- `filing`: this notebook's conventions for a new meeting, in words, for the agent that files it.\n\n" +
    `\`\`\`json\n${JSON.stringify({ notes: layout.notes, skip: layout.skip, transcript: layout.transcript, filing: layout.filing }, null, 2)}\n\`\`\`\n`;
}

// The files to copy to bring the meetings whose notes are `notes`, kept by `from`, into a notebook
// kept by `to`: [path in the one, path in the other], a note keeping its path under the notes'
// folder. A transcript comes along where both keep one.
export function bringPlan(notes, from, to) {
  const pairs = [];
  for (const note of notes) {
    if (!isNote(note, from)) continue;
    const dest = `${to.notes}/${note.slice(from.notes.length + 1)}`;
    pairs.push([note, dest]);
    if (transcriptOf(note, from) && transcriptOf(dest, to)) pairs.push([transcriptOf(note, from), transcriptOf(dest, to)]);
  }
  return pairs;
}

export function sameLayout(a, b) {
  return a.notes === b.notes && a.transcript === b.transcript && a.filing === b.filing &&
    a.skip.length === b.skip.length && a.skip.every((name, i) => name === b.skip[i]);
}
