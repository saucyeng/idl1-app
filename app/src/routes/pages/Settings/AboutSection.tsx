import { useState } from "react";

import { SpecRow } from "@/components/brand/SpecRow";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { AppChannel } from "../../../ipc/appUpdate";
import { BUILD, checkForUpdatesNow, effectiveChannel } from "../../../shell/channelUpdate";
import { sendFeedback } from "../../../shell/feedback";
import { openUpdateLink } from "../../../shell/openUpdateLink";
import { openUpdatePanel, restartToUpdate, updateState, versionLabel } from "../../../shell/updateState";
import { installUpdate, relaunchApp } from "../../../ipc/updater";
import { aboutRows } from "../../../shell/about";
import { prefsStore } from "../../../state/prefs";

/** What is running, Send feedback, and app updates. `engineVersion` is `null`
 *  while the shell is still asking for it. */
export default function AboutSection({ engineVersion }: { engineVersion: string | null }) {
  const rows = aboutRows(engineVersion, BUILD);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        {rows.map((row) => (
          <SpecRow key={row.label} label={row.label} value={row.value} />
        ))}
      </div>
      <Button className="h-12 text-base" onClick={() => sendFeedback(null, rows)}>
        Send feedback
      </Button>
      <AppUpdates />
    </div>
  );
}

/** Which channel to update from, and "Check for updates". Another channel's
 *  latest release is offered whatever its version, so a nightly user can go
 *  back to stable. */
function AppUpdates() {
  const update = updateState.use();
  const { ui } = prefsStore.use();
  const [checked, setChecked] = useState(false);

  if (BUILD === null) {
    return (
      <div className="flex flex-col gap-2 border-t border-rule pt-4">
        <span className="font-mono text-xs tracking-[var(--tracking-label)] text-fg-dim uppercase">App updates</span>
        <p className="font-mono text-xs text-fg-faint">A local build has no release channel, so it never checks for updates.</p>
      </div>
    );
  }
  const build = BUILD;
  const channel = effectiveChannel(ui.app_channel, build);

  function choose(value: AppChannel): void {
    // The build's own channel is stored as "follow the build" (null), so a
    // later build made for another channel is not pinned by an old pick.
    prefsStore.setUi({ app_channel: value === build.build_channel ? null : value });
    setChecked(false);
  }

  function check(): void {
    setChecked(true);
    void checkForUpdatesNow();
  }

  // Every state says something, or the button looks dead.
  let result: string | null = null;
  if (update.kind === "checking") result = "Checking…";
  else if (update.kind === "downloading") result = `Downloading the update… ${update.pct}%`;
  else if (update.kind === "ready") result = "Update downloaded. Restart to apply it.";
  else if (update.kind === "installing") result = "Installing — the app restarts when it's done…";
  else if (update.kind === "error" && checked) result = `Couldn't check: ${update.message}`;
  else if (update.kind === "idle" && checked) result = "Up to date.";
  const busy = update.kind === "checking" || update.kind === "downloading" || update.kind === "installing";

  return (
    <div className="flex flex-col gap-2 border-t border-rule pt-4">
      <span className="font-mono text-xs tracking-[var(--tracking-label)] text-fg-dim uppercase">App updates</span>
      <ToggleGroup
        type="single"
        aria-label="App release channel"
        value={channel}
        onValueChange={(value) => value && choose(value as AppChannel)}
      >
        <ToggleGroupItem value="stable">Stable</ToggleGroupItem>
        <ToggleGroupItem value="beta">Beta</ToggleGroupItem>
        <ToggleGroupItem value="nightly">Nightly</ToggleGroupItem>
      </ToggleGroup>
      {channel !== build.build_channel && (
        <p className="font-mono text-xs text-fg-faint">
          This build is {build.build_channel}. Check for updates offers the latest {channel} release to install over it. Your
          sessions stay, but an older version may not open everything a newer one saved.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {update.kind === "ready" ? (
          <Button emphasis="info" filled onClick={() => void restartToUpdate({ installUpdate, relaunchApp })}>
            Restart to update
          </Button>
        ) : (
          <Button disabled={busy} onClick={check}>
            Check for updates
          </Button>
        )}
        {update.kind === "available" && (
          <>
            <button type="button" className="font-mono text-sm text-fg underline" onClick={openUpdatePanel}>
              {versionLabel(update.version)} available
            </button>
            {update.link !== undefined && (
              <Button emphasis="info" filled onClick={() => openUpdateLink(update.link as string)}>
                Download
              </Button>
            )}
          </>
        )}
      </div>
      {result !== null && (
        <p role="status" className="font-mono text-xs text-fg-dim">
          {result}
        </p>
      )}
    </div>
  );
}
