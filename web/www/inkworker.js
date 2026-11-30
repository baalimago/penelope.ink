// PenGPT in a Worker of its own (ink.js): the handwriting model writes words and the drawing model
// draws what it is told, both as pen strokes. The code is components/pengpt's, cut from its page
// by the Makefile; the models are its release's, fetched once and kept in Cache storage.
import { Pen, Words, npz, accelerate } from "./pengpt/pen.js";

// The Makefile's PENGPT_MODELS: a new release is fetched again.
const MODELS = "models-2026-11-16";
// What each side needs: "draw" also needs the reader of typed words.
const FILES = { hand: ["hand"], draw: ["sketch", "words"] };
// How many tokens are sampled between looks at the next message.
const TURN = 16;

const held = new Map();
const turn = () => new Promise((done) => setTimeout(done));

async function bytes(name, report) {
  const url = new URL(`./pengpt/${name}.npz?v=${MODELS}`, import.meta.url).href;
  const store = await globalThis.caches?.open("pengpt").catch(() => null);
  const hit = await store?.match(url);
  if (hit) return hit.arrayBuffer();
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${name}.npz is not there (${response.status})`);
  const total = Number(response.headers.get("content-length")) || 0;
  const chunks = [];
  let got = 0;
  for (const reader = response.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    report(name, (got += value.length), total);
  }
  const buffer = await new Blob(chunks).arrayBuffer();
  if (store) {
    for (const old of await store.keys()) if (old.url.split("?")[0] === url.split("?")[0]) await store.delete(old);
    store.put(url, new Response(buffer)).catch(() => {});
  }
  return buffer;
}

const model = (name, Kind, report) => {
  if (!held.has(name)) held.set(name, bytes(name, report).then(npz).then((z) => accelerate(new Kind(z))));
  return held.get(name);
};

async function load(side, report) {
  const [pen, words] = await Promise.all(FILES[side].map((name) => model(name, name === "words" ? Words : Pen, report)));
  if (words && !pen.encoder) {
    const said = new Map();
    pen.encoder = (text) => said.get(text) ?? said.set(text, words.encode(text)).get(text);
  }
  return pen;
}

// A drawing's points, or null when it is not done within `cap` tokens: a drawing that long is a tangle.
async function draw(pen, text, seed, cap) {
  let state = seed >>> 0;
  const rng = () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32;
  const tokens = [];
  for (const token of pen.raw(text, "", [], 0.6, null, rng)) {
    if (token < pen.PAD) tokens.push(token);
    if (tokens.length > cap) return null;
    if (tokens.length % TURN === 0) await turn();
  }
  return pen.decode(tokens);
}

self.onmessage = async ({ data: m }) => {
  const report = (name, got, total) => postMessage({ progress: name, side: m.side, got, total });
  try {
    const pen = await load(m.side, report);
    if (m.write !== undefined) {
      const words = [];
      for await (const points of pen.write(m.write, m.writer, 0, null, 0)) words.push(points);
      return postMessage({ id: m.id, words }, words.map((w) => w.buffer));
    }
    if (m.draw !== undefined) {
      const points = await draw(pen, m.draw, m.seed, m.cap);
      return postMessage({ id: m.id, points }, points ? [points.buffer] : []);
    }
    postMessage({ id: m.id, ready: true });
  } catch (error) {
    postMessage({ id: m.id, error: error.message });
  }
};
