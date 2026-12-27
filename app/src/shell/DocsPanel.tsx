import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X } from "lucide-react";

import { readCliReference, readWorkbookReference } from "../ipc/docs";
import { closeDocs, docsPanel, type DocsPanelDoc } from "./docsPanelStore";
import { filterBlocks, parseDocsMarkdown } from "./docsMarkdown";
import { MarkdownBlock } from "./MarkdownBlock";

/** `doc`'s reader, and the words its loading/error states use. */
const DOC_SOURCES: Record<DocsPanelDoc, { read: () => Promise<string>; label: string }> = {
  workbook: { read: readWorkbookReference, label: "the workbook reference" },
  cli: { read: readCliReference, label: "the CLI reference" },
};

/** The bundled workbook or CLI reference, in the sidebar so that it can be
 *  read while a cell is being written. */
export default function DocsPanel() {
  const { doc, anchor, nonce } = docsPanel.use();
  const [cache, setCache] = useState<Partial<Record<DocsPanelDoc, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const markdown = cache[doc] ?? null;

  useEffect(() => {
    if (cache[doc] !== undefined) return;
    let cancelled = false;
    setError(null);
    DOC_SOURCES[doc]
      .read()
      .then((text) => {
        if (!cancelled) setCache((prev) => ({ ...prev, [doc]: text }));
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setError(
            e !== null && typeof e === "object" && "message" in e
              ? String((e as { message: unknown }).message)
              : `${DOC_SOURCES[doc].label[0].toUpperCase()}${DOC_SOURCES[doc].label.slice(1)} could not be read.`
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, [doc, cache]);

  const blocks = useMemo(() => (markdown === null ? [] : parseDocsMarkdown(markdown)), [markdown]);
  const shown = useMemo(() => filterBlocks(blocks, query), [blocks, query]);

  // `nonce` so that asking twice for the same word scrolls twice.
  useEffect(() => {
    if (anchor === null || markdown === null) return;
    setQuery(""); // a search may have filtered the target out
    scrollRef.current?.querySelector(`#${CSS.escape(anchor)}`)?.scrollIntoView({ block: "start" });
  }, [anchor, nonce, markdown]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-1 border-b border-rule px-2 py-1">
        <Search aria-hidden size={13} strokeWidth={1.5} className="shrink-0 text-fg-faint" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search the reference"
          aria-label={`Search ${DOC_SOURCES[doc].label}`}
          className="min-w-0 flex-1 bg-transparent text-label-2 text-fg outline-none placeholder:text-fg-faint"
        />
        <button
          type="button"
          onClick={closeDocs}
          aria-label="Close the reference"
          title="Close the reference"
          className="rounded-[var(--radius-structural)] p-1 text-fg-faint hover:text-fg"
        >
          <X aria-hidden size={13} strokeWidth={1.5} />
        </button>
      </div>

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto px-3 pb-6">
        {error !== null && <p className="py-3 text-body-2 text-hivis">{error}</p>}
        {error === null && markdown === null && <p className="py-3 text-body-2 text-fg-faint">Loading the reference…</p>}
        {error === null && markdown !== null && shown.length === 0 && (
          <p className="py-3 text-body-2 text-fg-faint">Nothing in the reference matches “{query}”.</p>
        )}
        {shown.map((block, index) => (
          <MarkdownBlock key={index} block={block} />
        ))}
      </div>
    </div>
  );
}
