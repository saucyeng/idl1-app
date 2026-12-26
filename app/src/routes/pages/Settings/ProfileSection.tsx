import { Input } from "@/components/ui/input";
import { prefsStore } from "../../../state/prefs";
import { useSavedText } from "./useSavedText";

/** The rider's name. `migrationNotice` says what became of an older one. */
export default function ProfileSection({ migrationNotice }: { migrationNotice: string | null }) {
  const riderName = useSavedText(prefsStore.use().engine.rider_name, (rider_name) => prefsStore.setEngine({ rider_name }));

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="idl1-settings-rider-name" className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">
        Rider name
      </label>
      <Input
        id="idl1-settings-rider-name"
        type="text"
        className="max-w-sm"
        value={riderName.value}
        onChange={(event) => riderName.onChange(event.target.value)}
      />
      <p className="font-mono text-xs text-fg-faint">
        Pre-filled into new sessions.
      </p>
      {riderName.failed ? (
        <p role="status" className="font-mono text-xs text-brand-accent">
          Your rider name could not be saved to this device. It will keep showing until you leave this screen.
        </p>
      ) : null}
      {migrationNotice !== null ? (
        <p role="status" className="font-mono text-xs text-fg-dim">
          {migrationNotice}
        </p>
      ) : null}
    </div>
  );
}
