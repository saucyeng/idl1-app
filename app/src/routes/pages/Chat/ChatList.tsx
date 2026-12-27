import { Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { listChats, type ChatSummary } from "../../../ipc/agent";
import { chatState, newChat, openChat, removeChat } from "../../../state/chat";

/** Every chat, the last used first. `onPick` follows a choice. */
export function ChatList({ onPick }: { onPick: () => void }) {
  const { chat, heard } = chatState.use();
  const [chats, setChats] = useState<ChatSummary[] | null>(null);

  // Listed again when a chat starts, ends or goes, not at its every step.
  const changes = [...heard.values()].map((c) => `${c.id} ${c.running}`).join();
  useEffect(() => {
    let stale = false;
    void listChats().then((list) => {
      if (!stale) setChats(list);
    });
    return () => {
      stale = true;
    };
  }, [changes]);

  return (
    <div className="flex flex-col gap-1 p-2">
      <Button
        type="button"
        className="mb-1 h-11 justify-start"
        onClick={() => {
          newChat();
          onPick();
        }}
      >
        <Plus /> New chat
      </Button>
      {chats?.length === 0 && <p className="px-3 py-2 text-sm text-fg-dim">What you ask is kept here, on this device.</p>}
      {chats?.map((item) => (
        <div key={item.id} className={cn("flex items-center hover:bg-control", item.id === chat?.id && "bg-control-active")}>
          <button
            type="button"
            className="flex min-h-12 min-w-0 flex-1 flex-col justify-center px-3 py-1 text-left"
            onClick={() => {
              void openChat(item.id);
              onPick();
            }}
          >
            <span className="w-full truncate text-sm text-fg">{item.title}</span>
            <span className="text-xs text-fg-dim">
              {heard.get(item.id)?.running === true ? "Answering" : new Date(item.used_ms).toLocaleDateString(undefined, { day: "numeric", month: "short" })}
            </span>
          </button>
          <button
            type="button"
            aria-label={`Delete ${item.title}`}
            className="grid size-11 shrink-0 place-items-center text-fg-faint hover:text-fg"
            onClick={() => {
              if (window.confirm("Delete this chat? The workbooks it made stay.")) void removeChat(item.id);
            }}
          >
            <Trash2 aria-hidden size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
