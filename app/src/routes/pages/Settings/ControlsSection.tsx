import { NoteBlock } from "@/components/brand/NoteBlock";
import { SpecRow } from "@/components/brand/SpecRow";
import { CONTROL_GROUPS } from "./controls";

/**
 * The Chart controls section: a read-only reference of the notebook chart's mouse-wheel, mouse and keyboard shortcuts
 * ({@link CONTROL_GROUPS}).
 *
 * The banner is required: the "mouse wheel" and "mouse" groups are a hand-written list that may not match the shipped
 * chart. The "keyboard" group is generated from `interaction/keymap.ts`'s bindings.
 */
export default function ControlsSection() {
  return (
    <div className="flex flex-col gap-4">
      <NoteBlock className="w-fit border-hivis text-hivis">
        Mouse wheel / mouse bindings are provisional — they land with the Notebook lane.
      </NoteBlock>
      {CONTROL_GROUPS.map((group) => (
        <div key={group.title} className="flex flex-col gap-1.5">
          <h3 className="font-mono text-xs uppercase tracking-[var(--tracking-label)] text-fg-dim">{group.title}</h3>
          {group.rows.map(([action, keystroke]) => (
            <SpecRow key={action} label={action} value={keystroke} />
          ))}
        </div>
      ))}
    </div>
  );
}
