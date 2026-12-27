import { ArrowUp, Square, X } from "lucide-react";
import { useState } from "react";

import { stopChat } from "../../../ipc/agent";
import { ask, chatState, newChat } from "../../../state/chat";

/** Where the rider types, with Stop in place of Send while an answer comes. */
export function Composer() {
  const { chat, ride } = chatState.use();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const running = chat?.running ?? false;

  const send = async () => {
    if (text.trim() === "" || sending || running) return;
    setSending(true);
    if (await ask(text)) setText("");
    setSending(false);
  };

  return (
    <div className="flex shrink-0 flex-col gap-1.5 border-t border-rule bg-surface p-2">
      {ride !== null && (
        <span className="flex w-fit max-w-full items-center border border-rule pl-2 text-xs text-fg-dim">
          <span className="truncate">About {ride.name}</span>
          <button type="button" aria-label="Ask about the whole library instead" className="grid size-8 shrink-0 place-items-center" onClick={() => newChat()}>
            <X aria-hidden size={14} />
          </button>
        </span>
      )}
      <div className="flex items-end gap-2">
        <textarea
          aria-label="Your question"
          placeholder="Ask about your rides"
          rows={1}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            // A phone's Enter is a new line: it has no Shift to hold for one.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || window.matchMedia("(pointer: coarse)").matches) return;
            event.preventDefault();
            void send();
          }}
          className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none border border-rule bg-control px-3 py-2.5 text-base text-fg outline-none placeholder:text-fg-faint focus-visible:border-focus"
        />
        {running && chat !== null ? (
          <button type="button" aria-label="Stop" className="grid size-11 shrink-0 place-items-center border border-rule text-fg" onClick={() => void stopChat(chat.id)}>
            <Square aria-hidden size={16} fill="currentColor" />
          </button>
        ) : (
          <button
            type="button"
            aria-label="Send"
            disabled={text.trim() === "" || sending}
            className="grid size-11 shrink-0 place-items-center bg-good text-bg disabled:opacity-40"
            onClick={() => void send()}
          >
            <ArrowUp aria-hidden size={20} />
          </button>
        )}
      </div>
    </div>
  );
}
