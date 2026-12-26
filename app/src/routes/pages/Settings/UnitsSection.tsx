import { useState } from "react";

import { SpecRow } from "@/components/brand/SpecRow";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { prefsStore } from "../../../state/prefs";
import { UNIT_SYSTEMS, unitSummary, type UnitSystem } from "./units";

/** The unit system and what it means for each kind of value.
 *  `migrationNotice` says what became of an older choice. */
export default function UnitsSection({ migrationNotice }: { migrationNotice: string | null }) {
  const system = prefsStore.use().engine.unit_system;
  const [writeFailed, setWriteFailed] = useState(false);
  const summary = unitSummary(system);

  function handleSelect(unit_system: UnitSystem): void {
    setWriteFailed(false);
    void prefsStore.setEngine({ unit_system }).then((ok) => setWriteFailed(!ok));
  }

  return (
    <div className="flex flex-col gap-4">
      <ToggleGroup
        type="single"
        aria-label="Unit system"
        value={system}
        onValueChange={(value) => value && handleSelect(value as UnitSystem)}
      >
        {UNIT_SYSTEMS.map((option) => (
          <ToggleGroupItem key={option.value} value={option.value}>
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p className="font-mono text-xs text-fg-faint">
        Changing the unit system does not retroactively convert existing channel values.
      </p>
      {writeFailed ? (
        <p role="status" className="font-mono text-xs text-brand-accent">
          Your unit system could not be saved to this device. It will keep showing until you leave this screen.
        </p>
      ) : null}
      {migrationNotice !== null ? (
        <p role="status" className="font-mono text-xs text-fg-dim">
          {migrationNotice}
        </p>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <SpecRow label="Speed" value={summary.speed} />
        <SpecRow label="Distance" value={summary.distance} />
        <SpecRow label="Pressure" value={summary.pressure} />
        <SpecRow label="Temperature" value={summary.temperature} />
        <SpecRow label="Force" value={summary.force} />
        <SpecRow label="Power" value={summary.power} />
        <SpecRow label="Spring rate" value={summary.springRate} />
      </div>
    </div>
  );
}
