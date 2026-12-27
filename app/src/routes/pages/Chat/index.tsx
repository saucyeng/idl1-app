import { History, Plus } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";

import { BrandSheet } from "@/components/brand/BrandSheet";
import { Button } from "@/components/ui/button";
import { sidebarSlots } from "../../../shell/slots";
import { account, ask, chatState, newChat } from "../../../state/chat";
import AiSection from "../Settings/AiSection";
import { ChatList } from "./ChatList";
import { Composer } from "./Composer";
import { Thread } from "./Thread";

const ABOUT_A_RIDE = [
  "How did my suspension do on this ride?",
  "Which lap was fastest, and where did I gain the time?",
  "What should I change on the bike before the next ride?",
];
const ABOUT_THE_LIBRARY = ["How have my lap times changed this month?", "Compare the suspension on my last two rides.", "Which ride used the most travel?"];

/** Chat: questions about the rides, answered in workbooks. */
export default function Chat() {
  const { chat, ride, error } = chatState.use();
  const keyless = account.use((a) => a !== null && a.key_ending === null);
  const sidebar = sidebarSlots.chat.use();
  const [listOpen, setListOpen] = useState(false);

  return (
    <div className="mx-auto flex h-full w-full max-w-3xl flex-col">
      {sidebar !== null && createPortal(<ChatList onPick={() => undefined} />, sidebar)}
      <div className="flex min-h-11 shrink-0 items-center gap-1 border-b border-rule pl-3">
        <h2 className="min-w-0 flex-1 truncate text-sm text-fg-dim">{chat?.title ?? "New chat"}</h2>
        {chat !== null && (
          <Button type="button" className="h-11 border-0 px-3" onClick={() => newChat()}>
            <Plus /> New
          </Button>
        )}
        {sidebar === null && (
          <Button type="button" className="h-11 border-0 px-3" aria-label="Earlier chats" onClick={() => setListOpen(true)}>
            <History />
          </Button>
        )}
      </div>

      {chat !== null ? (
        <Thread chat={chat} />
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-end gap-3 overflow-y-auto p-3">
          {keyless ? (
            <>
              <p className="text-base text-fg">Ask about your rides in plain words. Claude reads the data on this device, and puts its charts and numbers in a workbook.</p>
              <AiSection />
            </>
          ) : (
            (ride === null ? ABOUT_THE_LIBRARY : ABOUT_A_RIDE).map((question) => (
              <button key={question} type="button" className="min-h-12 border border-rule bg-surface px-3 py-2 text-left text-sm text-fg hover:bg-control" onClick={() => void ask(question)}>
                {question}
              </button>
            ))
          )}
        </div>
      )}

      {error !== null && (
        <p role="alert" className="shrink-0 px-3 py-2 text-sm text-brand-accent">
          {error.message}
        </p>
      )}
      {(!keyless || chat !== null) && <Composer />}

      <BrandSheet open={listOpen} onOpenChange={setListOpen} title="Chats">
        <ChatList onPick={() => setListOpen(false)} />
      </BrandSheet>
    </div>
  );
}
