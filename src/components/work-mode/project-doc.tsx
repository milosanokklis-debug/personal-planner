import Markdown, { type Components } from "react-markdown";

/** The doc's headings sit under the page's h1 and its "Doc" h2; links leave the site without an opener; images show their alt text, so the doc loads nothing. */
const COMPONENTS: Components = {
  h1: "h3", h2: "h4", h3: "h5", h4: "h6", h5: "h6", h6: "h6",
  img: ({ alt }) => <span className="text-wm-muted">[image: {alt}]</span>,
  a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}<span className="sr-only"> (opens in a new tab)</span></a>,
};

const DOC = [
  "grid min-w-0 gap-3 break-words",
  "[&_h3]:text-base [&_h3]:font-[650] [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-medium [&_h6]:text-wm-muted",
  "[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5",
  "[&_a]:text-wm-blue [&_a]:underline [&_a]:underline-offset-2 [&_a]:focus-visible:outline-2 [&_a]:focus-visible:outline-wm-blue",
  "[&_code]:font-wm-mono [&_code]:text-[13px] [&_pre]:overflow-x-auto [&_pre]:rounded-tile [&_pre]:border [&_pre]:border-wm-border [&_pre]:bg-wm-backdrop [&_pre]:p-3",
  "[&_blockquote]:border-l-2 [&_blockquote]:border-wm-border-strong [&_blockquote]:pl-3 [&_blockquote]:text-wm-muted",
  "[&_table]:block [&_table]:overflow-x-auto [&_td]:border [&_td]:border-wm-border [&_td]:px-2 [&_th]:border [&_th]:border-wm-border [&_th]:px-2",
].join(" ");

/** An agent-written doc (project doc, job handoff), read-only. Untrusted: react-markdown without rehype-raw shows raw HTML as text. */
export function ProjectDoc({ doc, empty = "No doc yet: the planner writes it." }: { doc: string; empty?: string }) {
  return doc.trim() ? <div className={DOC}><Markdown components={COMPONENTS}>{doc}</Markdown></div> : <p className="text-wm-subtle">{empty}</p>;
}
