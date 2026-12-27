import { Check, ChevronRight, FileText, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import type { ChatView } from "../../../ipc/agent";
import { toIpcError } from "../../../ipc/ipcError";
import { parseDocsMarkdown } from "../../../shell/docsMarkdown";
import { MarkdownBlock } from "../../../shell/MarkdownBlock";
import { useAppState } from "../../../state/AppState";
import { ask, chatRows, chatState, workbooksWritten, type ChatRow } from "../../../state/chat";
import AiSection from "../Settings/AiSection";
import { openAnswer } from "./openAnswer";

/** This close to the end counts as reading along, in CSS px. */
const AT_END_PX = 80;

/** One chat: what was asked, what was done about it, and the answer. */
export function Thread({ chat }: { chat: ChatView }) {
  const writing = chatState.use((state) => state.writing);
  const rows = useMemo(() => chatRows(chat.items), [chat.items]);
  const scroller = useRef<HTMLDivElement | null>(null);
  const following = useRef(true);

  useEffect(() => {
    following.current = true;
  }, [chat.id]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el !== null && following.current) el.scrollTop = el.scrollHeight;
  }, [chat, writing]);

  return (
    <div
      ref={scroller}
      className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3"
      onScroll={({ currentTarget: el }) => {
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight < AT_END_PX;
      }}
    >
      {rows.map((row, index) => (
        <Row key={index} row={row} />
      ))}
      {writing !== "" && <Reply text={writing} />}
      {chat.running && writing === "" && (
        <p role="status" className="flex items-center gap-2 text-sm text-fg-dim">
          <LoaderCircle aria-hidden size={14} className="animate-spin" /> Working on it
        </p>
      )}
      {!chat.running && workbooksWritten(chat.items).map((file) => <WorkbookButton key={file} file={file} chat={chat} />)}
      {chat.error !== null && (
        <p role="alert" className="text-sm text-brand-accent">
          {chat.error.message}
        </p>
      )}
      {chat.error?.kind === "agent_key" && <AiSection />}
      {!chat.running && chat.unfinished && (
        <Button type="button" className="h-11 self-start" onClick={() => void ask("")}>
          Carry on
        </Button>
      )}
    </div>
  );
}

function Row({ row }: { row: ChatRow }) {
  switch (row.kind) {
    case "you":
      return <p className="max-w-[85%] self-end border border-rule bg-surface-2 px-3 py-2 text-base whitespace-pre-wrap text-fg">{row.text}</p>;
    case "reply":
      return <Reply text={row.text} />;
    case "note":
      return <p className="text-sm text-fg-dim">{row.text}</p>;
    case "steps":
      return <Steps steps={row.steps} />;
  }
}

function Reply({ text }: { text: string }) {
  const blocks = useMemo(() => parseDocsMarkdown(text), [text]);
  return (
    <div className="min-w-0 [&_li]:text-base [&_li]:text-fg [&_p]:text-base [&_p]:text-fg">
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} block={block} />
      ))}
    </div>
  );
}

/** What was done between two messages: the last step, and all of them on a tap. */
function Steps({ steps }: { steps: Extract<ChatRow, { kind: "steps" }>["steps"] }) {
  const last = steps[steps.length - 1];
  if (steps.length === 1) return <Step step={last} />;
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex min-h-9 w-full items-center gap-1 text-left text-sm text-fg-dim">
        <ChevronRight aria-hidden size={14} className="shrink-0 transition-transform group-data-[state=open]:rotate-90" />
        {last.state === "running" ? <span className="truncate">{last.text}</span> : `${steps.length} steps`}
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-1 pl-4">
        {steps.map((step, index) => (
          <Step key={index} step={step} />
        ))}
      </CollapsibleContent>
    </Collapsible>
  );
}

const STEP_ICONS = { running: LoaderCircle, done: Check, failed: TriangleAlert } as const;

function Step({ step }: { step: Extract<ChatRow, { kind: "steps" }>["steps"][number] }) {
  const Icon = STEP_ICONS[step.state];
  return (
    <p className="flex items-start gap-2 text-sm text-fg-dim">
      <Icon aria-label={step.state} size={14} className={`mt-0.5 shrink-0 ${step.state === "running" ? "animate-spin" : ""}`} />
      <span className="min-w-0 break-words">{step.text}</span>
    </p>
  );
}

function WorkbookButton({ file, chat }: { file: string; chat: ChatView }) {
  const [state, dispatch] = useAppState();
  const [busy, setBusy] = useState(false);

  const open = async () => {
    setBusy(true);
    try {
      await openAnswer(file, chat.session_id, state.selection, (windows) => dispatch({ type: "SET_WINDOWS", windows }));
    } catch (thrown) {
      toast.error("The workbook didn't open", { description: toIpcError(thrown).message });
    }
    setBusy(false);
  };

  return (
    <Button type="button" emphasis="good" filled className="h-12 w-full justify-start text-base" disabled={busy} onClick={() => void open()}>
      <FileText /> <span className="truncate">Open {file.replace(/\.idl1wb$/, "")}</span>
    </Button>
  );
}
