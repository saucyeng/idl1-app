import { cn } from "@/lib/utils";
import type { Block, Inline } from "./docsMarkdown";

/** Renders one run of inlines. Links are rendered as anchors only for
 *  in-document `#` targets; an external URL is shown as plain text,
 *  because a navigation inside a Tauri webview would replace the app. */
function Inlines({ inlines }: { inlines: Inline[] }) {
  return (
    <>
      {inlines.map((inline, index) => {
        switch (inline.kind) {
          case "code":
            return (
              <code key={index} className="rounded-[var(--radius-structural)] bg-surface-2 px-1 font-mono text-[0.92em]">
                {inline.text}
              </code>
            );
          case "strong":
            return (
              <strong key={index} className="font-semibold text-fg">
                {inline.text}
              </strong>
            );
          case "link":
            return inline.href.startsWith("#") ? (
              <a
                key={index}
                href={inline.href}
                onClick={(event) => {
                  event.preventDefault();
                  document.getElementById(inline.href.slice(1))?.scrollIntoView({ block: "start" });
                }}
                className="text-accent underline underline-offset-2"
              >
                {inline.text}
              </a>
            ) : (
              <span key={index}>{inline.text}</span>
            );
          default:
            return <span key={index}>{inline.text}</span>;
        }
      })}
    </>
  );
}

const HEADING_CLASS: Record<number, string> = {
  1: "text-heading-1 text-fg",
  2: "text-heading-2 text-fg",
  3: "text-heading-3 text-fg",
  4: "font-mono text-label-1 text-fg",
};

/** One parsed block, in the references and in the chat. */
export function MarkdownBlock({ block }: { block: Block }) {
  switch (block.kind) {
    case "heading":
      return (
        <h3
          id={block.anchor}
          className={cn("scroll-mt-2 pt-3 pb-1", HEADING_CLASS[block.level] ?? "text-label-1 text-fg")}
        >
          <Inlines inlines={block.inlines} />
        </h3>
      );
    case "paragraph":
      return (
        <p className="py-1 text-body-2 text-fg-dim">
          <Inlines inlines={block.inlines} />
        </p>
      );
    case "code":
      return (
        <pre className="my-1 overflow-x-auto rounded-[var(--radius-structural)] bg-surface-2 p-2 font-mono text-label-2 text-fg">
          {block.text}
        </pre>
      );
    case "list": {
      const ListTag = block.ordered ? "ol" : "ul";
      return (
        <ListTag className={cn("py-1 text-body-2 text-fg-dim", block.ordered ? "list-decimal pl-8" : "list-disc pl-5")}>
          {block.items.map((item, index) => (
            <li key={index} className="py-0.5">
              <Inlines inlines={item} />
            </li>
          ))}
        </ListTag>
      );
    }
    case "table":
      return (
        <div className="my-1 overflow-x-auto">
          <table className="w-full border-collapse text-label-2">
            <thead>
              <tr>
                {block.header.map((cell, index) => (
                  <th key={index} className="border-b border-rule py-1 pr-2 text-left font-mono text-fg-faint">
                    <Inlines inlines={cell} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className="border-b border-rule py-1 pr-2 align-top text-fg-dim">
                      <Inlines inlines={cell} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}
