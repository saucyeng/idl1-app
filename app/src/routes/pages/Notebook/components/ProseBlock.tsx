import { useEffect, useMemo, useRef } from "react";
import type { KeyboardEvent, MouseEvent } from "react";

import type { ProseBlockContent } from "../model/proseBlocks";
import { proseSpanErrorMarker, proseSpanNoSelectionMarker } from "../model/proseSpanError";

/** Props for {@link ProseBlock}. */
export interface ProseBlockProps {
  /** What this block shows right now (`model/proseBlocks.ts`). */
  content: ProseBlockContent;
  /** Every inline `${…}` span's last-received `inlineResult.text`, by span id. A span with no entry yet shows its pending placeholder. */
  inlineResults: ReadonlyMap<string, string>;
  /** By span id; shown before any result. */
  spanErrors?: ReadonlyMap<string, string>;
  /**
   * `null` with zero or one window selected, otherwise the primary window's label (`model/jsCellNote.ts`'s
   * `primaryWindowNote`). A resolved `${…}` span is that window's own `evalInline` result, so with more than one window
   * selected the label is appended in parentheses. A span showing its error is left alone. Defaults to `null`.
   */
  windowNote?: string | null;
  /**
   * `true` when no session/window is selected at all (`AppState.selection.windows.length === 0`). An unresolved span
   * then shows the no-selection marker instead of its `${expr}` placeholder. Defaults to `false`, for a read-only
   * caller (print, the report view) that never has an empty selection.
   */
  noSelection?: boolean;
  /**
   * Opens this block in the prose mini-editor. When given, the rendered block becomes a click target and a focus stop
   * that answers Enter; when omitted (print, the report view, any read-only surface) it has no such affordance.
   */
  onEdit?: () => void;
}

/** Whether a click on a rendered prose block means "edit this". A click
 *  that finished a text selection, or landed on a link, meant the
 *  selection or the link — opening an editor would throw either away. */
function clickMeansEdit(target: EventTarget | null): boolean {
  if (target instanceof Element && target.closest("a") !== null) return false;

  const selection = typeof window === "undefined" ? null : window.getSelection();
  return selection === null || selection.isCollapsed;
}

/**
 * Renders one prose block (a cell's `prose_before`/`prose_after`, C2 §2.4).
 *
 * A `raw` block (no `eval_workbook` result yet for its cell) renders as plain text, `${…}` sources intact.
 *
 * An `html` block renders `CellOutput.prose_before_html`/`prose_after_html` (C3 §3.4) via `dangerouslySetInnerHTML` —
 * **the one place this app does so**. This is safe because the string is core output, not sandbox output: it is
 * `pulldown-cmark` HTML rendered by Rust with any author-typed HTML escaped, and never passes through the untrusted
 * sandbox realm. Every `${…}` placeholder (`<span data-span-id="…">`) inside it is filled below, after render, by
 * setting that element's `textContent` only — never by re-injecting HTML — from the sandbox's own `evalInline` result.
 */
export default function ProseBlock({ content, inlineResults, spanErrors, windowNote = null, noSelection = false, onEdit }: ProseBlockProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // One object per distinct HTML string. React 19 compares this prop by
  // identity and rewrites `innerHTML` whenever it changes, so a fresh
  // `{__html}` on every render wiped the span values the effect below had
  // filled in, on any re-render that did not also re-run that effect.
  const html = content.kind === "html" ? content.html : "";
  const innerHtml = useMemo(() => ({ __html: html }), [html]);

  useEffect(() => {
    if (content.kind !== "html") return;
    const container = containerRef.current;
    if (container === null) return;

    for (const span of content.spans) {
      const el = container.querySelector(`[data-span-id="${CSS.escape(span.id)}"]`);
      if (el === null) continue;

      const error = spanErrors?.get(span.id);
      if (error !== undefined) {
        // An errored span never renders a stale or plausible number — an `--accent` `⚠ name` marker in place, the
        // failure message only on hover (`model/proseSpanError.ts`).
        const marker = proseSpanErrorMarker(span.expr, error);
        el.textContent = marker.text;
        el.setAttribute("title", marker.title);
        el.classList.add("text-accent");
        continue;
      }
      el.classList.remove("text-accent");
      el.removeAttribute("title");
      const resolved = inlineResults.get(span.id);
      if (resolved === undefined) {
        if (noSelection) {
          // With nothing selected no result can ever arrive, so the span says so in place rather than showing the raw
          // template text (or, worse, the number it last resolved to).
          const marker = proseSpanNoSelectionMarker(span.expr);
          el.textContent = marker.text;
          el.setAttribute("title", marker.title);
          el.classList.add("text-accent");
          continue;
        }
        el.textContent = `\${${span.expr}}`;
        continue;
      }
      el.textContent = windowNote !== null ? `${resolved} (${windowNote})` : resolved;
    }
  }, [content, inlineResults, spanErrors, windowNote, noSelection]);

  const editProps =
    onEdit === undefined
      ? {}
      : {
          className: "prose-block prose-block-editable cursor-text rounded-sm outline-none hover:bg-control focus-visible:ring-1 focus-visible:ring-accent",
          role: "button",
          tabIndex: 0,
          title: "Click to edit this text",
          onClick: (event: MouseEvent) => {
            if (clickMeansEdit(event.target)) onEdit();
          },
          onKeyDown: (event: KeyboardEvent) => {
            if (event.key !== "Enter" || event.target !== event.currentTarget) return;
            event.preventDefault();
            onEdit();
          },
        };

  if (content.kind === "raw") {
    return (
      <div className="prose-block" {...editProps}>
        {content.text}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="prose-block"
      {...editProps}
      // SAFETY: `content.html` is core's own `prose_before_html`/`prose_after_html` (C3 §3.4) — see this component's
      // doc comment for why this is the one permitted `dangerouslySetInnerHTML` in the app.
      dangerouslySetInnerHTML={innerHtml}
    />
  );
}
