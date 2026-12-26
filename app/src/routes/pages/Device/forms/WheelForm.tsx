import { setWheelSlot } from "../config/edit";
import type { WheelSlot } from "../config/model";
import { CheckField, ConfigForm, Issues, NumberField } from "./ConfigForm";
import type { ConfigFormProps } from "./ConfigForm";

const SIDES = [
  ["front", "Front"],
  ["rear", "Rear"],
] as const;

/** Both wheel-speed sensors' settings (SPEC §23.3.3). */
export default function WheelForm({ config, onConfigChange, onClose }: ConfigFormProps) {
  return (
    <ConfigForm title="Wheel speed" onClose={onClose}>
      {SIDES.map(([side, label]) => {
        const slot = config.wheel_speed[side];
        const patch = (fields: Partial<WheelSlot>) => onConfigChange(setWheelSlot(config, side, fields));
        return (
          <fieldset key={side}>
            <legend>{label}</legend>
            <CheckField label="Enabled" checked={slot.enabled} onChange={(enabled) => patch({ enabled })} />
            <NumberField label="Points per revolution" min={1} value={slot.points_per_revolution} onChange={(points_per_revolution) => patch({ points_per_revolution })} />
            <NumberField label="Wheel circumference (mm)" min={1} value={slot.wheel_circumference_mm} onChange={(wheel_circumference_mm) => patch({ wheel_circumference_mm })} />
            <Issues config={config} path={`wheel_speed.${side}`} />
          </fieldset>
        );
      })}
    </ConfigForm>
  );
}
