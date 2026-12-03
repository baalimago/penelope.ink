// The agent's markdown as HTML for the page. What it writes is not trusted: raw HTML shows as
// text, images as their description, and only http(s) links leave the page. A link to a file
// of the notebook (file:///home/user/notebook/meetings/…, or meetings/… itself) opens it in
// the app instead: its `data-note` is the path under the notebook.
import { DEFAULT_LAYOUT, notebookPath } from "./layout.js";
import { Marked } from "../node_modules/marked/lib/marked.esm.js";

const escape = (s) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

// The layout of the notebook in use (layout.js), by which a link is told to name one of its files.
let current = DEFAULT_LAYOUT;
export function useLayout(layout) {
  current = layout;
}

// The path under the notebook that `href` names, if it names a meeting's file there.
export function notePath(href, layout = current) {
  return notebookPath(href, layout);
}

// Blocks of the pad a link in what Penelope says may point the user at (pointer.js): `[text](#provider-card)`.
const POINTABLE = new Set(["provider-card", "notebook-card"]);

const marked = new Marked({
  gfm: true,
  renderer: {
    html: ({ text }) => escape(text),
    image: ({ text }) => escape(text),
    link({ href, tokens }) {
      const text = this.parser.parseInline(tokens);
      const note = notePath(href);
      if (note) return `<a href="#" data-note="${escape(note)}">${text}</a>`;
      if (POINTABLE.has(href.slice(1)) && href.startsWith("#")) return `<a href="#" data-point="${href.slice(1)}">${text}</a>`;
      if (/^https?:\/\//i.test(href)) return `<a href="${escape(href)}" target="_blank" rel="noopener">${text}</a>`;
      return text;
    },
  },
});

export const renderMarkdown = (text) => marked.parse(text, { async: false });
