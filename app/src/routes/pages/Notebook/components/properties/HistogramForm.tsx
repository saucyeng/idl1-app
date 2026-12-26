import { ColourField } from "@/components/ui/colour-field";
import { FieldGroup } from "@/components/ui/field";
import { NumberField } from "@/components/ui/number-field";
import { SelectField, SwitchField } from "@/components/ui/select-field";
import { MAX_HISTOGRAM_BINS } from "@/ipc/histogram";
import { updateHistogramParams } from "../../model/propertiesForm";
import { axisLabel } from "../../plotForm/formats/format";
import { HISTOGRAM_NORMALISATIONS, type HistogramMarkProps, type HistogramParams, type HistogramPlotProps } from "../../plotForm/types";
import { AxisGroup, ChannelField, options, PresetField, suggestLabel, type ChartFormProps } from "./controls";

const BIN_COUNTS = [16, 32, 64, 128, 256];
const DEFAULT_BIN_COUNT = 64;
/** In the channel's own unit. */
const DEFAULT_BIN_WIDTH = 1;

/** A histogram's controls: its channel, binning and axes. */
export function HistogramForm({ props, channels, onChange }: ChartFormProps<HistogramPlotProps>) {
  const { mark } = props;
  const { histogram } = mark;
  const isCount = histogram.binMode === "count";
  const unit = channels.find((c) => c.id === mark.channel)?.unit;

  const patchMark = (patch: Partial<HistogramMarkProps>) => ({ ...props, mark: { ...mark, ...patch } });
  const patchHistogram = (patch: Partial<HistogramParams>) => onChange(updateHistogramParams(props, patch));

  return (
    <>
      <FieldGroup title="Distribution" className="properties-form-mark">
        <ChannelField
          value={mark.channel}
          channels={channels}
          onChange={(channel) => onChange(suggestLabel(patchMark({ channel }), "x", axisLabel(channels.find((c) => c.id === channel))))}
        />
        <ColourField label="Fill colour" value={mark.fill} onChange={(fill) => onChange(patchMark({ fill }))} />
        <NumberField
          label="Fill opacity"
          min={0}
          max={1}
          step={0.1}
          placeholder="auto"
          value={mark.fillOpacity ?? null}
          onChange={(value) => onChange(patchMark({ fillOpacity: value ?? undefined }))}
        />
      </FieldGroup>

      <FieldGroup title="Binning" className="properties-form-histogram-params">
        <SelectField
          label="Bins by"
          value={histogram.binMode}
          options={[
            { value: "count", label: "Count" },
            { value: "width", label: "Width" },
          ]}
          hint="Width is in the channel's own unit; the engine derives the bin count."
          onChange={(value) => {
            if (value === "count") patchHistogram({ binMode: "count", binValue: DEFAULT_BIN_COUNT });
            else if (value === "width") patchHistogram({ binMode: "width", binValue: DEFAULT_BIN_WIDTH });
          }}
        />
        {isCount && <PresetField label="Bin count" value={histogram.binValue} presets={BIN_COUNTS} onChange={(value) => patchHistogram({ binValue: Number(value) })} />}
        <NumberField
          label={isCount ? "Bin count" : "Bin width"}
          unit={isCount ? "bins" : unit}
          min={isCount ? 1 : undefined}
          max={isCount ? MAX_HISTOGRAM_BINS : undefined}
          step={isCount ? 1 : 0.1}
          value={histogram.binValue}
          hint={isCount ? `At most ${MAX_HISTOGRAM_BINS}.` : undefined}
          onChange={(binValue) => binValue !== null && patchHistogram({ binValue })}
        />
        <SwitchField label="Centre on zero" checked={histogram.symmetric} onChange={(symmetric) => patchHistogram({ symmetric })} />
        <SelectField
          label="Y values"
          value={histogram.normalise}
          options={options(HISTOGRAM_NORMALISATIONS, (n) => (n === "counts" ? "Sample count" : "Share of window"))}
          hint="Share makes two windows of different lengths comparable."
          onChange={(value) => value !== undefined && patchHistogram({ normalise: value as HistogramParams["normalise"] })}
        />
      </FieldGroup>

      <AxisGroup axis="x" title="Value axis" props={props} unit={unit} onChange={onChange} />
      <AxisGroup axis="y" title={histogram.normalise === "counts" ? "Count axis" : "Share axis"} props={props} scale="non-negative" onChange={onChange} />
    </>
  );
}
