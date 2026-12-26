import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { SectionHead } from "@/components/brand/SectionHead";
import { cn } from "@/lib/utils";
import { getSettings } from "../../../ipc/app";
import { sidebarSlots } from "../../../shell/slots";
import { useAppState } from "../../../state/AppState";
import { prefsStore, savedPrefs } from "../../../state/prefs";
import AboutSection from "./AboutSection";
import ControlsSection from "./ControlsSection";
import DataSection from "./DataSection";
import FirmwareSection from "./FirmwareSection";
import HowTosSection from "./HowTosSection";
import { migrationDone, migrationNotice, runPrefsMigration, type MigrationOutcome } from "./prefsMigration";
import ProfileSection from "./ProfileSection";
import { SECTIONS, defaultSectionId, sectionById } from "./sections";
import SyncSection from "./SyncSection";
import ThemeSection from "./ThemeSection";
import UnitsSection from "./UnitsSection";

/** Settings: a list of sections and the one picked. */
export default function Settings() {
  const [selectedId, setSelectedId] = useState<string>(defaultSectionId);
  const [appState] = useAppState();
  const [migration, setMigration] = useState<MigrationOutcome | null>(null);

  useEffect(() => {
    let live = true;
    void runPrefsMigration({ done: migrationDone, saved: savedPrefs, getSettings, setEngine: prefsStore.setEngine }).then((outcome) => {
      if (live) setMigration(outcome);
    });
    return () => {
      live = false;
    };
  }, []);

  const selected = sectionById(selectedId) ?? SECTIONS[0];
  const sidebarNode = sidebarSlots.settings.use();

  // In the sidebar where there is one, else above the section.
  const sectionList = (
    <ul className="flex shrink-0 flex-col gap-1 p-2">
      {SECTIONS.map((section) => (
        <li
          key={section.id}
          className={cn(
            "cursor-pointer rounded-[var(--radius-structural)] px-3 py-2 hover:bg-control",
            section.id === selected.id && "bg-control-active font-medium",
          )}
          onClick={() => setSelectedId(section.id)}
        >
          <div className="font-mono text-sm text-fg">{section.label}</div>
          <p className="font-mono text-xs text-fg-dim">{section.description}</p>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="flex h-full flex-col gap-4 overflow-auto p-4 min-[720px]:items-start min-[720px]:overflow-hidden">
      {sidebarNode === null ? sectionList : createPortal(sectionList, sidebarNode)}
      <div className="flex min-w-0 w-full flex-1 flex-col gap-4 min-[720px]:h-full min-[720px]:max-w-[720px] min-[720px]:overflow-auto">
        <SectionHead>{selected.label}</SectionHead>
        <p className="font-mono text-xs text-fg-dim">{selected.description}</p>
        {selected.id === "profile" ? (
          <ProfileSection migrationNotice={migrationNotice(migration, "rider_name")} />
        ) : selected.id === "units" ? (
          <UnitsSection migrationNotice={migrationNotice(migration, "unit_system")} />
        ) : selected.id === "data" ? (
          <DataSection />
        ) : selected.id === "sync" ? (
          <SyncSection store={prefsStore} />
        ) : selected.id === "firmware" ? (
          <FirmwareSection store={prefsStore} />
        ) : selected.id === "controls" ? (
          <ControlsSection />
        ) : selected.id === "theme" ? (
          <ThemeSection />
        ) : selected.id === "howTos" ? (
          <HowTosSection />
        ) : selected.id === "about" ? (
          <AboutSection engineVersion={appState.engineVersion} />
        ) : (
          <p>Built in a later task.</p>
        )}
      </div>
    </div>
  );
}
