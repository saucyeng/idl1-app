import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { setAgentKey, setAgentModel, type AgentAccount } from "../../../ipc/agent";
import { toIpcError } from "../../../ipc/ipcError";
import { account } from "../../../state/chat";

/** The Claude account the chat uses: its key, and which model answers. */
export default function AiSection() {
  const current = account.use();
  const [error, setError] = useState<string | null>(null);

  /** Saves a change; resolves to whether it went through. */
  const save = async (change: Promise<AgentAccount>): Promise<boolean> => {
    setError(null);
    try {
      account.set(await change);
      return true;
    } catch (thrown) {
      setError(toIpcError(thrown).message);
      return false;
    }
  };

  if (current === null) return null;
  return (
    <div className="flex max-w-md flex-col gap-5">
      {current.key_ending === null ? (
        <KeyForm save={save} />
      ) : (
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-fg">Using the Claude key ending in {current.key_ending}</p>
          <Button type="button" className="h-11" onClick={() => void save(setAgentKey(""))}>
            Remove
          </Button>
        </div>
      )}
      {error !== null && (
        <p role="alert" className="text-sm text-brand-accent">
          {error}
        </p>
      )}
      <fieldset className="flex flex-col gap-1.5">
        <legend className="pb-1.5 text-sm text-fg-dim">Which model answers</legend>
        {current.models.map((model) => (
          <label
            key={model.id}
            className={cn("flex min-h-14 cursor-pointer items-center gap-3 border px-3 py-2", model.id === current.model ? "border-hivis bg-surface-2" : "border-rule")}
          >
            <input type="radio" name="agent-model" checked={model.id === current.model} onChange={() => void save(setAgentModel(model.id))} className="accent-[var(--hivis)]" />
            <span className="flex flex-col">
              <span className="text-sm font-medium text-fg">{model.name}</span>
              <span className="text-xs text-fg-dim">{model.note}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}

function KeyForm({ save }: { save: (change: Promise<AgentAccount>) => Promise<boolean> }) {
  const [key, setKey] = useState("");
  const [checking, setChecking] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setChecking(true);
    if (await save(setAgentKey(key))) setKey("");
    setChecking(false);
  };

  return (
    <form className="flex flex-col gap-2" onSubmit={(event) => void submit(event)}>
      <label htmlFor="idl1-agent-key" className="text-sm text-fg">
        Claude API key
      </label>
      <div className="flex gap-2">
        <Input
          id="idl1-agent-key"
          type="password"
          autoComplete="off"
          autoCapitalize="none"
          placeholder="sk-ant-…"
          className="h-11"
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
        <Button type="submit" emphasis="good" filled className="h-11" disabled={key.trim() === "" || checking}>
          {checking ? "Checking…" : "Save"}
        </Button>
      </div>
      <p className="text-xs text-fg-dim">
        Make one at platform.claude.com, under API keys. Anthropic bills you for what the chat uses. The key stays on this device; what you ask, and the ride data
        needed to answer it, go to Anthropic.
      </p>
    </form>
  );
}
