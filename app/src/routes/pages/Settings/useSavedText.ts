import { useEffect, useRef, useState } from "react";

/** Milliseconds after the last keystroke before a field is saved. */
const SAVE_DELAY_MS = 500;

/** A text setting being typed in: shows every keystroke, saves once the typing
 *  pauses. `failed` is true after a save that didn't take. */
export function useSavedText(stored: string, save: (text: string) => Promise<boolean>) {
  const [draft, setDraft] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  function onChange(text: string): void {
    setDraft(text);
    setFailed(false);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void save(text).then((ok) => setFailed(!ok)), SAVE_DELAY_MS);
  }

  return { value: draft ?? stored, onChange, failed };
}
