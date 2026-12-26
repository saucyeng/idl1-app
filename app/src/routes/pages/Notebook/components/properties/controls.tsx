import { useState, type ReactNode } from "react";

import { FieldGroup } from "@/components/ui/field";
import { NumberField } from "@/components/ui/number-field";
import { SelectField, TextField, type SelectFieldOption } from "@/components/ui/select-field";
import { updateXAxis, updateYAxis, yScaleChoiceOf, yScaleSelectOptions } from "../../model/propertiesForm";
import type { ChannelOption } from "../../plotForm/formats/format";
import type { PlotProps } from "../../plotForm/types";

/** What each chart kind's controls are given. */
export interface ChartFormProps<P extends PlotProps> {
  props: P;
  channels: readonly ChannelOption[];
  onChange: (next: PlotProps) => void;
}

const CUSTOM = "custom";

/** Select options for `values`, labelled by `label`. */
export function options<T extends string | number>(values: readonly T[], label: (value: T) => string = String): SelectFieldOption[] {
  return values.map((value) => ({ value: String(value), label: label(value) }));
}

/** A channel picker. */
export function ChannelField({ label = "Channel", value, channels, hint, onChange }: { label?: string; value: string; channels: readonly ChannelOption[]; hint?: string; onChange: (id: string) => void }) {
  return <SelectField label={label} value={value} hint={hint} options={channels.map((c) => ({ value: c.id, label: c.label }))} onChange={(id) => id !== undefined && onChange(id)} />;
}

/** A size in pixels; empty is Plot's own default. */
export function PixelField({ label, value, onChange }: { label: string; value: number | undefined; onChange: (value: number | undefined) => void }) {
  return <NumberField label={label} unit="px" min={0} step={0.5} placeholder="auto" value={value ?? null} onChange={(next) => onChange(next ?? undefined)} />;
}

/** Picks one of a few usual numbers. A value typed elsewhere shows as "Custom…". */
export function PresetField({ label, value, presets, hint, disabled, extra = [], onChange }: { label: string; value: string | number; presets: readonly number[]; hint?: string; disabled?: boolean; extra?: SelectFieldOption[]; onChange: (value: string) => void }) {
  const offered = [...options(presets), ...extra];
  const known = offered.some((o) => o.value === String(value));
  return (
    <SelectField
      label={label}
      value={known ? String(value) : CUSTOM}
      hint={hint}
      disabled={disabled}
      options={known ? offered : [...offered, { value: CUSTOM, label: "Custom…" }]}
      onChange={(next) => next !== undefined && next !== CUSTOM && onChange(next)}
    />
  );
}

/** Min and max of an axis. Half a domain is not one, so the text typed is
 *  kept here until both ends are numbers; clearing either end is "auto". */
function DomainFields({ domain, unit, onChange }: { domain: [number, number] | undefined; unit?: string; onChange: (domain: [number, number] | undefined) => void }) {
  const [ends, setEnds] = useState<[number | null, number | null]>(domain ?? [null, null]);

  function edit(end: 0 | 1, value: number | null): void {
    const next: typeof ends = end === 0 ? [value, ends[1]] : [ends[0], value];
    setEnds(next);
    const [min, max] = next;
    if (min === null || max === null) onChange(undefined);
    else if (Number.isFinite(min) && Number.isFinite(max)) onChange([min, max]);
  }

  return (
    <>
      <NumberField label="Domain min" value={ends[0]} unit={unit} placeholder="auto" onChange={(value) => edit(0, value)} />
      <NumberField label="Domain max" value={ends[1]} unit={unit} placeholder="auto" onChange={(value) => edit(1, value)} />
    </>
  );
}

/** An axis's label and domain, plus the y axis's scale when `scale` says what
 *  values it holds. `before` and `children` go around them. */
export function AxisGroup({ axis, title, props, unit, scale, before, children, onChange }: {
  axis: "x" | "y";
  title: string;
  props: PlotProps;
  unit?: string;
  scale?: "signed" | "non-negative";
  before?: ReactNode;
  children?: ReactNode;
  onChange: (next: PlotProps) => void;
}) {
  const update = axis === "x" ? updateXAxis : updateYAxis;
  const choices = scale === undefined ? [] : yScaleSelectOptions(props.y, scale);
  return (
    <FieldGroup title={title} className={`properties-form-${axis}-axis`}>
      {before}
      <TextField label="Label" value={props[axis]?.label ?? ""} placeholder="auto" onChange={(value) => onChange(update(props, { label: value === "" ? undefined : value }))} />
      <DomainFields domain={props[axis]?.domain} unit={unit} onChange={(domain) => onChange(update(props, { domain }))} />
      {scale !== undefined && (
        <SelectField
          label="Scale"
          value={yScaleChoiceOf(props.y)}
          options={choices.map((c) => ({ value: c.value, label: c.label }))}
          onChange={(value) => {
            const choice = choices.find((c) => c.value === value);
            if (choice !== undefined) onChange(updateYAxis(props, choice.patch));
          }}
        />
      )}
      {children}
    </FieldGroup>
  );
}

/** `props` with `label` on an axis that has none yet: picking a channel names
 *  its axis, but never overwrites a name. */
export function suggestLabel(props: PlotProps, axis: "x" | "y", label: string | undefined): PlotProps {
  if (label === undefined || props[axis]?.label !== undefined) return props;
  return axis === "x" ? updateXAxis(props, { label }) : updateYAxis(props, { label });
}
