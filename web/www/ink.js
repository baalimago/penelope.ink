// Real ink from PenGPT (inkworker.js), once it has loaded; until then, and wherever it cannot
// write, the pad shows what it always did: its font, and the doodles' own shapes. The handwriting
// model (6 MB) is fetched from the start, a line of the arrival's checklist (arrival.js), and
// writes the pen's notes while it doodles (doodles.js). The drawing model (76 MB) is fetched only
// once the user says yes, and draws the doodles. The page's own text stays in the font.

const SVG = "http://www.w3.org/2000/svg";
// The hand the pad writes in, one of the model's 1,192.
export const HAND = "xnhd2";
// The model's x-height, in its own units, and the font's (Caveat) in ems: the size ink is written at.
const X_HEIGHT = 0.123;
const FONT_X_HEIGHT = 0.36;
// Ems to one of a glyph's units, a thousandth of the model's.
export const INK_EM = FONT_X_HEIGHT / X_HEIGHT / 1000;
// Glyphs kept for the next visit, at most this many.
const KEPT = 600;
// A drawing longer than this many tokens is dropped, and this many wait drawn for the pen.
const CAP = 320;
const SPARE = 3;
// What the pen draws: things the drawing model knows by name.
export const PROMPTS = [
  "a coffee cup", "a lightbulb", "a calendar", "a microphone", "a rocket", "a clock", "a flower", "a sun", "a tree", "a house",
  "a fish", "a bird", "a bicycle", "an umbrella", "a key", "a book", "a pencil", "a star", "a cloud", "a sailboat",
  "an envelope", "a telephone", "a cactus", "a mushroom", "a snail", "an apple", "a teapot", "a paper airplane", "a mountain", "a moon",
];

// What the handwriting model writes as it is spelled: an English word of letters and digits,
// apostrophes inside it. Other marks and letters it drops or garbles, and a lone letter or digit
// but "a" it often leaves out.
export const inkable = (word) => word.length <= 18 && /^(?:a|[A-Za-z0-9]{2,}(?:'[A-Za-z]+)*)$/.test(word);

// `text` in order as [{ text, key }]: `key` is the word to ask the model for, null for what stays in the font.
export function pieces(text) {
  const out = [];
  let at = 0;
  for (const match of text.matchAll(/[\p{L}\p{N}]+(?:['’]\p{L}+)*/gu)) {
    const key = match[0].replaceAll("’", "'");
    if (!inkable(key)) continue;
    if (match.index > at) out.push({ text: text.slice(at, match.index), key: null });
    out.push({ text: match[0], key });
    at = match.index + match[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), key: null });
  return out;
}

// The pen-down runs of `points` (x, y, down; three numbers a point), each as [[x, y], ...].
export function strokesOf(points) {
  const out = [];
  let run = null;
  for (let i = 0; i < points.length; i += 3) {
    if (points[i + 2] !== 1) run = null;
    else if (run) run.push([points[i], points[i + 1]]);
    else out.push((run = [[points[i], points[i + 1]]]));
  }
  return out;
}

// The box round `points`: { x, y, w, h }.
export function boundsOf(points) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < points.length; i += 3) {
    x0 = Math.min(x0, points[i]);
    x1 = Math.max(x1, points[i]);
    y0 = Math.min(y0, points[i + 1]);
    y1 = Math.max(y1, points[i + 1]);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// A stroke as path data, its points scaled by `k` and moved by (dx, dy).
const pathOf = (stroke, k, dx, dy) =>
  stroke.map(([x, y], i) => `${i ? "L" : "M"}${(x * k + dx).toFixed(1)} ${(y * k + dy).toFixed(1)}`).join("") + (stroke.length === 1 ? "l0.1 0" : "");

// A drawing's `points` in a box from (0, 0) whose longer side is `size`: { w, h, strokes }, each
// stroke its path data, in the order the pen drew them.
export function fitted(points, size) {
  const box = boundsOf(points);
  const k = size / Math.max(box.w, box.h, 1e-6);
  return { w: box.w * k, h: box.h * k, strokes: strokesOf(points).map((stroke) => pathOf(stroke, k, -box.x * k, -box.y * k)) };
}

// A written word's `points` as a glyph: { w, strokes }, each stroke [x, y, x, y, ...] in whole
// units from the word's left edge, the baseline at y 0.
export function glyph(points) {
  const box = boundsOf(points);
  const strokes = strokesOf(points).map((stroke) => stroke.flatMap(([x, y]) => [Math.round((x - box.x) * 1000), Math.round(y * 1000)]));
  return { w: Math.round(box.w * 1000), strokes };
}

// A glyph's strokes as path data, scaled by `k` and moved by (dx, dy).
export const strokePaths = (made, k = 1, dx = 0, dy = 0) =>
  made.strokes.map((stroke) => {
    let d = "";
    for (let i = 0; i < stroke.length; i += 2) d += `${i ? "L" : "M"}${+(stroke[i] * k + dx).toFixed(1)} ${+(stroke[i + 1] * k + dy).toFixed(1)}`;
    return stroke.length === 2 ? `${d}l0.1 0` : d;
  });

export class Ink {
  // `store` keeps the user's answer about the drawing model; `spawn` starts the worker; `phone`
  // is true on a phone, which is never asked for 76 MB.
  constructor({ store, spawn = () => new Worker(new URL("./inkworker.js", import.meta.url), { type: "module" }), phone = false }) {
    this.store = store;
    this.spawn = spawn;
    this.phone = phone;
    // Each side is "idle", "loading", "ready" or "failed".
    this.hand = "idle";
    this.drawing = "idle";
    // "yes", "no", or null while the user has not said.
    this.wants = store.get("ink-drawings");
    this.fetched = new Map();
    // Each word asked for, and its glyph once written: null for one the model did not write.
    this.asked = new Map();
    this.glyphs = new Map();
    // Counts the glyphs written, so a reader knows when to look again.
    this.version = 0;
    try {
      const kept = JSON.parse(store.get("ink-words") ?? "null");
      if (kept?.hand === HAND) for (const [word, made] of Object.entries(kept.words)) this.glyphs.set(word, made);
    } catch {}
    this.spare = [];
    // `context()` gives what the meeting offers to draw (main.js); each is tried once.
    this.context = null;
    this.tried = new Set();
    this.waiting = new Map();
    this.listeners = [];
    this.calls = 0;
  }

  on(listener) {
    this.listeners.push(listener);
  }

  tell() {
    for (const listener of this.listeners) listener();
  }

  async call(message) {
    if (!this.worker) {
      this.worker = this.spawn();
      this.worker.onmessage = ({ data }) => this.heard(data);
      this.worker.onerror = () => {
        for (const { resolve } of this.waiting.values()) resolve({ error: "the worker failed" });
        this.waiting.clear();
      };
    }
    const id = ++this.calls;
    return new Promise((resolve) => {
      this.waiting.set(id, { resolve });
      this.worker.postMessage({ ...message, id });
    });
  }

  heard(data) {
    if (data.progress) {
      if (data.side === "draw") {
        this.fetched.set(data.progress, [data.got, data.total]);
        this.tell();
      }
      return;
    }
    this.waiting.get(data.id)?.resolve(data);
    this.waiting.delete(data.id);
  }

  // Fetches the handwriting model, and the drawing model if the user said yes before.
  async start() {
    if (this.hand !== "idle") return;
    this.hand = "loading";
    // A browser that cannot start the worker counts as a model that did not load.
    this.hand = (await this.call({ side: "hand" }).catch(() => ({}))).ready ? "ready" : "failed";
    this.tell();
    if (this.wants === "yes") this.fetchDrawing();
  }

  // The user's answer to "draw real doodles?", kept for later visits.
  answer(yes) {
    this.wants = yes ? "yes" : "no";
    this.store.set("ink-drawings", this.wants);
    this.tell();
    if (yes) this.fetchDrawing();
  }

  async fetchDrawing() {
    if (this.drawing === "loading" || this.drawing === "ready") return;
    this.drawing = "loading";
    this.tell();
    this.drawing = (await this.call({ side: "draw" })).ready ? "ready" : "failed";
    this.tell();
    this.fill();
  }

  // How far the drawing model's download is, 0 to 1.
  get progress() {
    let got = 0;
    for (const [bytes] of this.fetched.values()) got += bytes;
    return Math.min(1, got / 75_721_058);
  }

  // The glyph of `word` if it is written already: null for a word the model cannot write.
  glyph(word) {
    return this.glyphs.get(word);
  }

  // The glyph of `word`, written by the model the first time; null where it cannot.
  word(word) {
    if (this.glyphs.has(word)) return Promise.resolve(this.glyphs.get(word));
    if (this.hand !== "ready" || !inkable(word)) return Promise.resolve(null);
    if (!this.asked.has(word)) {
      this.asked.set(word, this.call({ side: "hand", write: word, writer: HAND }).then(({ words }) => {
        const made = words?.length === 1 && words[0].length >= 6 ? glyph(words[0]) : null;
        this.glyphs.set(word, made);
        this.version += 1;
        this.keep();
        return made;
      }));
    }
    return this.asked.get(word);
  }

  // Keeps the glyphs for the next visit, a while after the last was written.
  keep() {
    clearTimeout(this.keeping);
    this.keeping = setTimeout(() => {
      const words = Object.fromEntries([...this.glyphs].filter(([, made]) => made).slice(0, KEPT));
      try {
        this.store.set("ink-words", JSON.stringify({ hand: HAND, words }));
      } catch {}
    }, 3000);
    this.keeping.unref?.();
  }

  // A drawing that is ready, { w, h, strokes, said } in a box `size` on its longer side, or null:
  // the doodles then draw one of their own shapes. `said` is what it was asked to be when that
  // came from the meeting (`context`), else null. Taking one has the next drawn.
  take(size) {
    const next = this.spare.shift();
    this.fill();
    return next ? { ...fitted(next.points, size), said: next.said } : null;
  }

  async fill() {
    if (this.filling || this.drawing !== "ready") return;
    this.filling = true;
    for (let failed = 0; this.spare.length < SPARE && failed < 6;) {
      // What the meeting offers is tried once each, two drawings in three; the rest are things the model knows.
      const fresh = (this.context?.() ?? []).filter((text) => !this.tried.has(text));
      const said = fresh.length && Math.random() < 0.67 ? fresh[Math.floor(Math.random() * fresh.length)] : null;
      if (said) this.tried.add(said);
      const draw = said ?? PROMPTS[Math.floor(Math.random() * PROMPTS.length)];
      const { points } = await this.call({ side: "draw", draw, seed: Math.floor(Math.random() * 2 ** 31), cap: CAP });
      if (points && strokesOf(points).length) this.spare.push({ points, said });
      else if (!said) failed += 1;
    }
    this.filling = false;
  }
}

// The phrases of a note's markdown worth a drawing: its lines and sentences of two to eight words, without the marks.
export function phrases(markdown) {
  const plain = markdown.replace(/^---[\s\S]*?\n---/, "").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`#>|]/g, "");
  const out = [];
  for (const bit of plain.split(/[\n.;:!?]+/)) {
    const text = bit.replace(/^\s*(?:[-+]|\d+\))\s*/, "").replace(/\s+/g, " ").trim();
    const words = text.split(" ").length;
    if (text.length <= 60 && words >= 2 && words <= 8 && /[A-Za-z]{3}/.test(text) && !out.includes(text)) out.push(text);
  }
  return out;
}

// What the pen is asked to draw from the meeting: slivingdoc's lines in the machine's log, the
// notebook's titles, and phrases of the notes at hand.
export function promptsFrom({ log = [], titles = [], notes = [] }) {
  const lines = log.filter((entry) => entry.text.startsWith("slivingdoc")).slice(-12).map((entry) => entry.text.slice(0, 80));
  return [...new Set([...lines, ...titles.filter(Boolean), ...notes.flatMap((note) => phrases(note ?? ""))])];
}

// The question about the drawing model, in the sidebar (index.html #ink-ask): asked once the
// handwriting is up, then how far the download is, then gone.
export function askForDrawings(doc, ink) {
  const box = doc.querySelector("#ink-ask");
  if (!box) return;
  const [says, yes, no] = ["#ink-ask-says", "#ink-yes", "#ink-no"].map((s) => box.querySelector(s));
  yes.onclick = () => ink.answer(true);
  no.onclick = () => ink.answer(false);
  const render = () => {
    const asking = ink.wants === null && ink.hand === "ready" && !ink.phone;
    const fetching = ink.wants === "yes" && ink.drawing === "loading";
    const failed = ink.wants === "yes" && ink.drawing === "failed";
    box.hidden = !(asking || fetching || failed);
    yes.hidden = no.hidden = !asking;
    if (asking) says.textContent = "Want the pen to draw real doodles? That fetches a 76 MB drawing model, once.";
    if (fetching) says.textContent = `Fetching the drawing model… ${Math.round(ink.progress * 100)}%`;
    if (failed) says.textContent = "The drawing model did not load. The pen keeps to its own doodles.";
  };
  ink.on(render);
  render();
}
