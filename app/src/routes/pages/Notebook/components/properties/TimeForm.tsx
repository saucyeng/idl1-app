import { Button } from "@/components/ui/button";
import { ColourField } from "@/components/ui/colour-field";
import { FieldGroup } from "@/components/ui/field";
import { SelectField, SwitchField } from "@/components/ui/select-field";
import { addMark, moveMark, removeMark, setTimeXField, setZeroLine, timeXFieldOf, updateMark } from "../../model/propertiesForm";
import { TIME_CHART_X_AXIS_OPTIONS } from "../../model/xMode";
import { axisLabel } from "../../plotForm/formats/format";
import { MARK_NAMES, type MarkProps, type TimePlotProps } from "../../plotForm/types";
import { AxisGroup, ChannelField, options, PixelField, suggestLabel, type ChartFormProps } from "./controls";

const SESSION_SCOPE = "session";

/** A time chart's controls: its marks and axes. */
export function TimeForm({ props, channels, laps, onChange }: ChartFormProps<TimePlotProps> & { laps: readonly { number: number }[] }) {
  /** The first mark names the y axis. */
  function pickChannel(index: number, id: string): void {
    const next = updateMark(props, index, { channel: id });
    onChange(index === 0 ? suggestLabel(next, "y", axisLabel(channels.find((c) => c.id === id))) : next);
  }

  function renderMark(mark: MarkProps, index: number) {
    return (
      <div key={index} className="properties-form-mark-row flex flex-col gap-[var(--nb-pad)] border-l border-rule pl-[var(--nb-gap)]">
        <ChannelField value={mark.channel} channels={channels} onChange={(id) => pickChannel(index, id)} />
        <SelectField
          label="Mark type"
          value={mark.mark}
          options={options(MARK_NAMES)}
          onChange={(value) => value !== undefined && onChange(updateMark(props, index, { mark: value as MarkProps["mark"] }))}
        />
        <SelectField
          label="Scope"
          value={String(mark.lap ?? SESSION_SCOPE)}
          options={[{ value: SESSION_SCOPE, label: "Session" }, ...laps.map((lap) => ({ value: String(lap.number), label: `Lap ${lap.number}` }))]}
          onChange={(value) => onChange(updateMark(props, index, { lap: value === undefined || value === SESSION_SCOPE ? null : Number(value) }))}
        />
        <ColourField label="Stroke colour" value={mark.stroke} onChange={(stroke) => onChange(updateMark(props, index, { stroke }))} />
        <PixelField label="Stroke width" value={mark.strokeWidth} onChange={(strokeWidth) => onChange(updateMark(props, index, { strokeWidth }))} />
        <div className="flex justify-end gap-[var(--nb-pad)]">
          <Button type="button" size="sm" emphasis="normal" onClick={() => onChange(moveMark(props, index, index - 1))} disabled={index === 0} title="Move up" aria-label={`Move mark ${index + 1} up`}>
            ↑
          </Button>
          <Button type="button" size="sm" emphasis="normal" onClick={() => onChange(moveMark(props, index, index + 1))} disabled={index === props.marks.length - 1} title="Move down" aria-label={`Move mark ${index + 1} down`}>
            ↓
          </Button>
          <Button type="button" size="sm" emphasis="normal" onClick={() => onChange(removeMark(props, index))}>
            Remove mark {index + 1}
          </Button>
        </div>
      </div>
    );
  }

  const xField = timeXFieldOf(props) ?? "t";
  return (
    <>
      <FieldGroup title="Marks" className="properties-form-marks">
        {props.marks.map(renderMark)}
        <Button type="button" size="sm" emphasis="normal" onClick={() => onChange(addMark(props, channels[0]?.id ?? ""))}>
          Add mark
        </Button>
      </FieldGroup>
      <AxisGroup
        axis="x"
        title="X axis"
        props={props}
        onChange={onChange}
        before={
          <SelectField
            label="Axis"
            value={xField}
            hint={TIME_CHART_X_AXIS_OPTIONS.find((o) => o.value === xField)?.blurb}
            options={TIME_CHART_X_AXIS_OPTIONS.map((o) => ({
              value: o.value,
              label: o.disabledReason === undefined ? o.label : `${o.label} (unavailable)`,
              disabled: o.disabledReason !== undefined,
              title: o.disabledReason,
            }))}
            onChange={(value) => {
              if (value === "t" || value === "tr") onChange(setTimeXField(props, value === "tr" ? "tr" : undefined));
            }}
          />
        }
      />
      <AxisGroup axis="y" title="Y axis" props={props} scale="signed" onChange={onChange}>
        <SwitchField label="Zero line" checked={props.zeroLine === true} onChange={(checked) => onChange(setZeroLine(props, checked))} />
      </AxisGroup>
    </>
  );
}
