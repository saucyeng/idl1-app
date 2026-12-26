import { ColourField } from "@/components/ui/colour-field";
import { FieldGroup } from "@/components/ui/field";
import { NumberField } from "@/components/ui/number-field";
import { SwitchField } from "@/components/ui/select-field";
import { MAX_SCATTER_POINTS } from "@/ipc/scatter";
import { updateScatterParams } from "../../model/propertiesForm";
import { axisLabel } from "../../plotForm/formats/format";
import type { ScatterMarkProps, ScatterPlotProps } from "../../plotForm/types";
import { AxisGroup, ChannelField, PixelField, PresetField, suggestLabel, type ChartFormProps } from "./controls";

const POINT_BUDGETS = [1024, 4096, 16384, 65536];

/** A scatter's controls: its two channels, the point cloud and its axes. */
export function ScatterForm({ props, channels, onChange }: ChartFormProps<ScatterPlotProps>) {
  const { mark } = props;
  const channel = (id: string) => channels.find((c) => c.id === id);
  const patchMark = (patch: Partial<ScatterMarkProps>) => ({ ...props, mark: { ...mark, ...patch } });

  return (
    <>
      <FieldGroup title="Channels" className="properties-form-mark">
        <ChannelField
          label="X channel"
          value={mark.xChannel}
          channels={channels}
          onChange={(xChannel) => onChange(suggestLabel(patchMark({ xChannel }), "x", axisLabel(channel(xChannel))))}
        />
        <ChannelField
          label="Y channel"
          value={mark.yChannel}
          channels={channels}
          hint={mark.xChannel === mark.yChannel ? "Both axes are the same channel, so every point sits on the diagonal." : undefined}
          onChange={(yChannel) => onChange(suggestLabel(patchMark({ yChannel }), "y", axisLabel(channel(yChannel))))}
        />
        <ColourField label="Point colour" value={mark.fill} onChange={(fill) => onChange(patchMark({ fill }))} />
        <PixelField label="Point radius" value={mark.r} onChange={(r) => onChange(patchMark({ r }))} />
      </FieldGroup>

      <FieldGroup title="Cloud" className="properties-form-scatter-params">
        <PresetField
          label="Point budget"
          value={mark.scatter.pointBudget}
          presets={POINT_BUDGETS}
          hint="The engine decimates to this by uniform stride."
          onChange={(value) => onChange(updateScatterParams(props, { pointBudget: Number(value) }))}
        />
        <NumberField
          label="Point budget"
          unit="points"
          min={1}
          max={MAX_SCATTER_POINTS}
          step={512}
          value={mark.scatter.pointBudget}
          hint={`At most ${MAX_SCATTER_POINTS}.`}
          onChange={(pointBudget) => pointBudget !== null && onChange(updateScatterParams(props, { pointBudget }))}
        />
        <SwitchField label="Equal aspect" checked={mark.scatter.equalAspect} onChange={(equalAspect) => onChange(updateScatterParams(props, { equalAspect }))} />
      </FieldGroup>

      <AxisGroup axis="x" title="X axis" props={props} unit={channel(mark.xChannel)?.unit} onChange={onChange} />
      <AxisGroup axis="y" title="Y axis" props={props} unit={channel(mark.yChannel)?.unit} scale="signed" onChange={onChange} />
    </>
  );
}
