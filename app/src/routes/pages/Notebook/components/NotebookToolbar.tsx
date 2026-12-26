import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  childrenOf,
  COMMAND_IDS,
  coreCommands,
  type CommandId,
  type RibbonGroupId,
  type TieredCommand,
} from "../../../../shell/commandTiers";
import { runCommand, useRegisteredCommands } from "../../../../shell/commandRegistry";
import { formatShortcut, usesCommandGlyph } from "../../../../shell/menuModel";
import { showOccasional } from "../../../../shell/ribbonPrefs";
import {
  NOTEBOOK_TOOLBAR_GROUPS,
  toolbarLayout,
  withMeasuredGroupWidths,
  type MeasuredGroupWidth,
  type ToolbarGroupId,
} from "../../../../shell/toolbarLayout";
import { isLayoutPresetId, LAYOUT_PRESETS } from "../../../../shell/layoutPresets";
import { setActiveLayoutPreset, useActiveLayoutPreset } from "../../../../shell/layoutPreset";
import type { DockPanelId } from "../../../../shell/dockLayout";
import { studioColumns, toggleStudioColumn } from "../../../../shell/studioColumns";
import type { OutputRegister } from "../../../../state/theme";
import PlaybackTransport from "../interaction/PlaybackTransport";
import { INPUT_MAP_PRESETS, inputMapPreset } from "../interaction/inputMap";
import type { Notebook } from "../hooks/useNotebook";
import type { Report } from "../hooks/useReport";
import { denseMode } from "../model/denseMode";
import { notebookPrefs, updateNotebookPrefs } from "../model/notebookPrefs";
import { X_MODE_OPTIONS } from "../model/xMode";
import { NO_SELECTION_TEXT, windowChipGroups } from "../model/windowChip";
import { RibbonBigButton, RibbonMenuItem, RibbonMenuSeparator, RibbonSmallButton, RibbonSplitButton, RibbonSubmenu } from "./RibbonButton";

const GROUP_LABELS: Record<ToolbarGroupId, string> = {
  panels: "Panels",
  file: "Workbook",
  library: "Library",
  view: "View",
  window: "Selection",
  transport: "Playback",
};

export interface NotebookToolbarProps {
  notebook: Notebook;
  report: Report;
  register: OutputRegister;
  onRegisterChange: (register: OutputRegister) => void;
  /** False on a phone, which has no panels, and holds the workbook and
   *  library commands in its own menus. */
  hasPanels: boolean;
  /** Which window playback follows, when several are selected. */
  followingWindowLabel: string | null;
}

/** The row's own width, CSS px; 0 until measured. Set in the next frame, or the observer reports
 *  that it is being fed its own changes. */
function useRowWidth(ref: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    const node = ref.current;
    if (node === null || typeof ResizeObserver === "undefined") return;
    let frame = 0;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry === undefined) return;
      const nextWidth = entry.contentRect.width;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setWidth(nextWidth));
    });
    observer.observe(node);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [ref]);

  return width;
}

/** Every group's width as last drawn, CSS px. A group that has moved to the "⋯" menu keeps its last
 *  width, or the row would swing between fitting and not fitting. */
function useGroupWidths(): {
  measured: ReadonlyMap<ToolbarGroupId, MeasuredGroupWidth>;
  groupRef: (id: ToolbarGroupId, labelled: boolean) => (node: HTMLDivElement | null) => void;
} {
  const [measured, setMeasured] = useState<ReadonlyMap<ToolbarGroupId, MeasuredGroupWidth>>(() => new Map());
  const nodes = useRef(new Map<ToolbarGroupId, HTMLDivElement>());
  const observed = useRef(new Map<Element, ToolbarGroupId>());
  const pending = useRef(new Map<ToolbarGroupId, { width: number; labelled: boolean }>());
  const frame = useRef(0);
  const observer = useRef<ResizeObserver | null>(null);
  // Whether each group was last drawn with labels, for the observer to file its width under.
  const labelStates = useRef(new Map<ToolbarGroupId, boolean>());

  const groupRef = (id: ToolbarGroupId, labelled: boolean) => (node: HTMLDivElement | null) => {
    labelStates.current.set(id, labelled);
    if (node === null) nodes.current.delete(id);
    else nodes.current.set(id, node);
  };

  // After every render, because which groups are on the row depends on these widths. The observer
  // is kept: a new one would report every group again, without end.
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;

    if (observer.current === null) {
      const commit = () => {
        frame.current = 0;
        const updates = pending.current;
        pending.current = new Map();
        if (updates.size === 0) return;
        setMeasured((previous) => {
          let changed = false;
          const next = new Map(previous);
          for (const [id, { width, labelled }] of updates) {
            const field: keyof MeasuredGroupWidth = labelled ? "labelledWidth" : "compactWidth";
            const before = next.get(id) ?? {};
            if (before[field] === width) continue;
            next.set(id, { ...before, [field]: width });
            changed = true;
          }
          // The same map when nothing changed, which ends the measuring.
          return changed ? next : previous;
        });
      };

      observer.current = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const id = observed.current.get(entry.target);
          if (id === undefined) continue;
          // Zero, for a hidden row, would make every layout seem to fit.
          const width = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
          if (width <= 0) continue;
          pending.current.set(id, { width, labelled: labelStates.current.get(id) === true });
        }
        if (frame.current === 0) frame.current = requestAnimationFrame(commit);
      });
    }

    const live = new Set(nodes.current.values());
    for (const [node, id] of observed.current) {
      if (live.has(node as HTMLDivElement)) continue;
      observer.current.unobserve(node);
      observed.current.delete(node);
      pending.current.delete(id);
    }
    for (const [id, node] of nodes.current) {
      if (observed.current.has(node)) continue;
      observed.current.set(node, id);
      observer.current.observe(node);
    }
  });

  useEffect(() => {
    return () => {
      cancelAnimationFrame(frame.current);
      observer.current?.disconnect();
      observer.current = null;
      observed.current = new Map();
    };
  }, []);

  return { measured, groupRef };
}

function GroupDivider() {
  return <span aria-hidden className="h-[var(--space-5)] w-px shrink-0 bg-rule" />;
}

/** What the row knows of a command beyond the table of commands. */
interface CommandState {
  run: () => void;
  enabled: boolean;
  /** Undefined for a command that is not a switch. */
  checked?: boolean;
  /** Instead of the table's. */
  label?: string;
  /** Why it can't run. */
  title?: string;
}

/** The notebook's ribbon: one row that never wraps, scrolls or overlaps. `shell/commandTiers.ts`
 *  says which commands are buttons and which are behind them. Groups that don't fit lose their
 *  labels, then move whole into a "⋯" menu, last first; the window chip and the playback controls
 *  always stay. */
export default function NotebookToolbar({ notebook, report, register, onRegisterChange, hasPanels, followingWindowLabel }: NotebookToolbarProps) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const width = useRowWidth(rowRef);
  const { measured, groupRef } = useGroupWidths();
  const registered = useRegisteredCommands();
  const occasionalShown = showOccasional.use();
  const columns = studioColumns.use();
  const dense = denseMode.use();
  const prefs = notebookPrefs.use();
  const activePreset = useActiveLayoutPreset();
  const { workbooks, document, playback } = notebook;
  const { dirtyCellIds, frontMatterDirty, handle, markdown } = document.state;
  const dirty = dirtyCellIds.size > 0 || frontMatterDirty;
  const commandGlyph = usesCommandGlyph(typeof navigator === "undefined" ? "" : navigator.userAgent);

  // A phone has only some groups, and room is kept only for those that exist.
  const specs = useMemo(() => {
    const present = NOTEBOOK_TOOLBAR_GROUPS.filter((spec) => hasPanels || !["panels", "file", "library"].includes(spec.id));
    return withMeasuredGroupWidths(measured, present);
  }, [measured, hasPanels]);

  const layout = useMemo(() => toolbarLayout(width, specs), [width, specs]);
  const labelled = layout.labelled;

  const chipGroups = useMemo(() => windowChipGroups(notebook.selection, notebook.sessions.detailsByWindow), [notebook.selection, notebook.sessions.detailsByWindow]);

  const distanceOption = X_MODE_OPTIONS.find((option) => option.value === "distance");

  const panelToggle = (id: DockPanelId): CommandState => ({ run: () => toggleStudioColumn(id), enabled: hasPanels, checked: columns[id] });

  /** The commands whose state the ribbon shows; the registry has the rest. */
  const local: Partial<Record<CommandId, CommandState>> = {
    [COMMAND_IDS.viewToggleCells]: panelToggle("cells"),
    [COMMAND_IDS.viewToggleGraph]: panelToggle("graph"),
    [COMMAND_IDS.viewToggleProperties]: panelToggle("properties"),
    [COMMAND_IDS.workbookSave]: {
      run: () => void document.save(),
      enabled: handle !== null && !document.saveUnavailable,
      title: document.saveNote ?? "Save this workbook",
    },
    [COMMAND_IDS.workbookExportReport]: {
      run: () => void report.exportPdf(),
      enabled: handle !== null && markdown !== null && !report.exporting,
      label: report.exporting ? "Building…" : undefined,
      title: "Export this notebook as a PDF report",
    },
    [COMMAND_IDS.libraryRescan]: {
      run: () => void workbooks.rescan(),
      enabled: !workbooks.rescanning,
      label: workbooks.rescanning ? "Rescanning…" : undefined,
      title: "A workbook file copied into the workbooks folder appears here after a rescan.",
    },
    [COMMAND_IDS.viewToggleDense]: {
      run: () => denseMode.set(!dense),
      enabled: true,
      checked: dense,
      title: "Stack cells with no gaps, padding or chrome rows",
    },
    [COMMAND_IDS.viewXAxisTime]: {
      run: () => updateNotebookPrefs({ x_mode: "time" }),
      enabled: true,
      checked: prefs.x_mode === "time",
    },
    [COMMAND_IDS.viewXAxisDistance]: {
      run: () => updateNotebookPrefs({ x_mode: "distance" }),
      enabled: distanceOption !== undefined && distanceOption.disabledReason === undefined,
      checked: prefs.x_mode === "distance",
      title: distanceOption?.disabledReason,
    },
  };

  /** A command nothing has registered is disabled, not hidden. */
  function stateOf(entry: TieredCommand): CommandState {
    const own = local[entry.id];
    if (own !== undefined) return own;
    const id = entry.command;
    if (id === null) return { run: () => undefined, enabled: true };
    return {
      run: () => runCommand(id),
      enabled: registered.has(id),
      title: registered.has(id) ? undefined : `${entry.label} is not available right now.`,
    };
  }

  function menuItem(entry: TieredCommand): ReactNode {
    const state = stateOf(entry);
    return (
      <RibbonMenuItem
        key={entry.id}
        label={state.label ?? entry.label}
        icon={entry.icon}
        shortcut={formatShortcut(entry.shortcut, commandGlyph)}
        disabled={!state.enabled}
        checked={state.checked}
        title={state.title}
        onSelect={state.run}
      />
    );
  }

  /** The gesture presets, which the table of commands can't list. */
  function pointerModeSubmenu(entry: TieredCommand): ReactNode {
    return (
      <RibbonSubmenu key={entry.id} label={entry.label} icon={entry.icon}>
        {INPUT_MAP_PRESETS.map((preset) => (
          <RibbonMenuItem
            key={preset.id}
            label={preset.label}
            shortcut={null}
            disabled={false}
            checked={preset.id === inputMapPreset(prefs.input_map_preset_id).id}
            onSelect={() => updateNotebookPrefs({ input_map_preset_id: preset.id })}
          />
        ))}
      </RibbonSubmenu>
    );
  }

  /** What is behind a command's chevron. */
  function dropdownFor(parent: CommandId): ReactNode {
    const occasional = childrenOf(parent, "occasional");
    const rare = childrenOf(parent, "rare");
    return (
      <>
        {occasional.map((entry) => (entry.submenu === true ? pointerModeSubmenu(entry) : menuItem(entry)))}
        {rare.length > 0 && (
          <>
            {occasional.length > 0 && <RibbonMenuSeparator />}
            <RibbonSubmenu label="More" title="Maintenance, diagnostics and view toggles">
              {rare.map((entry) => (entry.submenu === true ? pointerModeSubmenu(entry) : menuItem(entry)))}
            </RibbonSubmenu>
          </>
        )}
      </>
    );
  }

  function coreButton(entry: TieredCommand): ReactNode {
    const state = stateOf(entry);
    const label = state.label ?? entry.label;
    const dropdown = dropdownFor(entry.id);
    const hasMenu = childrenOf(entry.id, "occasional").length > 0 || childrenOf(entry.id, "rare").length > 0;

    if (!hasMenu) {
      return (
        <RibbonBigButton
          key={entry.id}
          icon={entry.icon}
          label={label}
          labelled={labelled}
          disabled={!state.enabled}
          pressed={state.checked}
          title={state.title}
          onClick={state.run}
        />
      );
    }

    return (
      <RibbonSplitButton
        key={entry.id}
        icon={entry.icon}
        label={label}
        labelled={labelled}
        disabled={!state.enabled}
        pressed={state.checked}
        title={state.title}
        onClick={entry.command === null ? null : state.run}
      >
        {dropdown}
      </RibbonSplitButton>
    );
  }

  /** The commands of `group` that a setting puts on the row as small buttons. */
  function promoted(group: RibbonGroupId): ReactNode {
    if (!occasionalShown) return null;
    const entries = coreCommands(group).flatMap((core) =>
      childrenOf(core.id, "occasional").filter((entry) => entry.command !== null && entry.toggle !== true && entry.submenu !== true),
    );
    return entries.map((entry) => {
      const state = stateOf(entry);
      return (
        <RibbonSmallButton
          key={entry.id}
          label={state.label ?? entry.label}
          disabled={!state.enabled}
          title={state.title}
          onClick={state.run}
        />
      );
    });
  }

  function workbookChip(): ReactNode {
    const { entry } = workbooks;
    if (entry === null || entry.kind === "empty") return null;
    const name = entry.kind === "choice" ? (entry.choices.find((choice) => choice.workbook_id === entry.workbookId)?.name ?? null) : null;
    if (name === null) return null;

    return (
      <span
        className="flex min-w-0 shrink-0 items-center gap-[var(--nb-pad)] font-mono text-[length:var(--nb-text-label)] text-fg-dim"
        title={dirty ? `${name} — unsaved edits` : name}
      >
        <span className="max-w-[16ch] truncate">{name}</span>
        {dirty && <span aria-label="Unsaved edits" className="size-[5px] shrink-0 rounded-full bg-accent" />}
      </span>
    );
  }

  /** The same on the row and in the "⋯" menu. */
  function group(id: ToolbarGroupId, labelled: boolean): ReactNode {
    switch (id) {
      case "panels":
        return hasPanels ? (
          <div className="flex flex-nowrap items-center gap-[var(--nb-gap)]" role="group" aria-label="Notebook panels">
            {coreCommands("panels").map((entry) => coreButton(entry))}
          </div>
        ) : null;

      case "file":
        return (
          <div className="flex flex-nowrap items-center gap-[var(--nb-gap)]">
            {coreCommands("file").map((entry) => coreButton(entry))}
            {promoted("file")}
            {workbookChip()}
          </div>
        );

      case "library":
        return (
          <div className="flex flex-nowrap items-center gap-[var(--nb-gap)]">
            {coreCommands("library").map((entry) => coreButton(entry))}
            {promoted("library")}
          </div>
        );

      case "view":
        return (
          <div className="flex flex-nowrap items-center gap-[var(--nb-gap)]">
            {coreCommands("view").map((entry) => coreButton(entry))}
            <RegisterSwitch register={register} onRegisterChange={onRegisterChange} labelled={labelled} />
            {/* Pressing the active layout again reports "", which is ignored. */}
            {/* A phone has no columns to arrange. */}
            {hasPanels && (
              <ToggleGroup
                type="single"
                density="tight"
                aria-label="Layout preset"
                value={activePreset === "custom" ? "" : activePreset}
                onValueChange={(id: string) => {
                  if (isLayoutPresetId(id)) setActiveLayoutPreset(id);
                }}
              >
                {LAYOUT_PRESETS.map((preset) => (
                  <ToggleGroupItem key={preset.id} value={preset.id} title={preset.title}>
                    <span aria-hidden>{preset.glyph}</span>
                    {labelled && <span className="ml-[var(--nb-pad)]">{preset.label}</span>}
                    {!labelled && <span className="sr-only">{preset.label}</span>}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            )}
          </div>
        );

      case "window":
        return (
          <div className="flex min-w-0 flex-nowrap items-center gap-[var(--nb-gap)] font-mono text-[length:var(--nb-text-label)]" aria-label="Selected windows">
            {/* A phone has no file group to carry the name. */}
            {!hasPanels && workbookChip()}
            {chipGroups.length === 0 ? (
              <span className="truncate text-fg-faint">{NO_SELECTION_TEXT}</span>
            ) : (
              chipGroups.map((chip) => (
                <span
                  key={chip.sessionId}
                  className="flex min-w-0 shrink-0 items-center gap-[var(--nb-pad)] rounded-[var(--radius-structural)] border border-rule bg-control px-[var(--nb-pad)] py-px"
                  title={`${chip.sessionText} — ${chip.spans.map((s) => s.text).join(", ")}`}
                >
                  {/* Bounded, or a long name would push every other group into the menu. */}
                  <span className="max-w-[14ch] truncate text-fg">{chip.sessionText}</span>
                  {chip.spans.map((span) => (
                    <span key={span.key} className="flex shrink-0 items-center gap-px text-fg-dim">
                      <span aria-hidden className="size-[6px] shrink-0" style={{ background: `var(${span.colour})` }} />
                      {span.text}
                    </span>
                  ))}
                </span>
              ))
            )}
          </div>
        );

      case "transport":
        return (
          <PlaybackTransport
            playing={playback.playing}
            cursorTUs={playback.cursorTUs}
            onToggle={playback.toggle}
            disabled={!notebook.active}
            routeVisible={notebook.active}
            speed={playback.speed}
            onSpeedChange={playback.setSpeed}
            mode={playback.mode}
            onModeChange={playback.setMode}
            followingWindowLabel={followingWindowLabel}
          />
        );
    }
  }

  const inline = layout.inline.filter((id) => group(id, labelled) !== null);

  return (
    <div
      ref={rowRef}
      className="idl-dense flex h-[var(--shell-ribbon-h)] flex-nowrap items-center gap-[var(--nb-gap)] overflow-hidden border-b border-rule bg-surface px-[var(--nb-gap)]"
      role="toolbar"
      aria-label="Notebook"
    >
      {inline.map((id, index) => (
        /* `shrink-0`: a group that shrank would draw over the next one. The divider is outside the
           measured box. */
        <div key={id} className={`flex shrink-0 flex-nowrap items-center gap-[var(--nb-gap)] ${id === "transport" ? "mx-auto" : ""}`}>
          {index > 0 && <GroupDivider />}
          <div ref={groupRef(id, labelled)} className="flex min-w-0 shrink-0 flex-nowrap items-center gap-[var(--nb-gap)]">
            {group(id, labelled)}
          </div>
        </div>
      ))}
      {layout.overflow.length > 0 && (
        <Popover>
          <PopoverTrigger asChild>
            {hasPanels ? (
              <Button type="button" size="icon-sm" emphasis="normal" aria-label="More toolbar controls" title="More toolbar controls">
                ⋯
              </Button>
            ) : (
              <Button type="button" size="sm" emphasis="normal">
                View
              </Button>
            )}
          </PopoverTrigger>
          {}
          <PopoverContent align="end" className="idl-dense flex w-auto flex-col gap-[var(--space-3)] p-[var(--space-3)]">
            {layout.overflow.map((id) => {
              const contents = group(id, true);
              if (contents === null) return null;
              return (
                <div key={id} className="flex flex-col gap-[var(--nb-pad)]">
                  <span className="font-mono text-[length:var(--nb-text-label)] tracking-[var(--tracking-label)] text-fg-dim">{GROUP_LABELS[id]}</span>
                  {contents}
                </div>
              );
            })}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

/** Paper or studio. */
function RegisterSwitch({ register, onRegisterChange, labelled }: { register: OutputRegister; onRegisterChange: (register: OutputRegister) => void; labelled: boolean }) {
  return (
    <ToggleGroup
      type="single"
      density="tight"
      value={register}
      onValueChange={(v) => v && onRegisterChange(v as OutputRegister)}
      aria-label="Output register"
    >
      <ToggleGroupItem value="paper" title="Paper">
        {labelled ? "Paper" : "P"}
      </ToggleGroupItem>
      <ToggleGroupItem value="studio" title="Studio">
        {labelled ? "Studio" : "S"}
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
