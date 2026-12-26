import { removeAnalogChannel, upsertAnalogChannel } from "../config/edit";
import type { AnalogChannel } from "../config/model";
import { CheckField, ConfigForm, Issues, NumberField, PinField, TextField } from "./ConfigForm";
import type { ConfigFormProps } from "./ConfigForm";

/** One analog channel's settings (SPEC §23.3.4), by its `key`. */
export default function AnalogForm({ config, channelKey, onConfigChange, onClose }: ConfigFormProps & { channelKey: string }) {
  const index = config.analog.channels.findIndex((c) => c.key === channelKey);
  const channel = config.analog.channels[index];
  if (channel === undefined) return null;

  const issues = (field: string) => <Issues config={config} path={`analog.channels[${index}].${field}`} />;
  const patch = (fields: Partial<AnalogChannel>) => onConfigChange(upsertAnalogChannel(config, { ...channel, ...fields }));
  const remove = () => {
    onConfigChange(removeAnalogChannel(config, channelKey));
    onClose();
  };

  return (
    <ConfigForm title="Analog channel" onClose={onClose} actions={<button type="button" onClick={remove}>Delete</button>}>
      <TextField label="Label" value={channel.label} onChange={(label) => patch({ label })} />
      {issues("label")}
      <TextField label="Units" value={channel.units} onChange={(units) => patch({ units })} />
      <PinField label="ADC pin" value={channel.adc_pin} onChange={(adc_pin) => patch({ adc_pin })} />
      {issues("adc_pin")}
      <NumberField label="Scale" value={channel.scale} onChange={(scale) => patch({ scale })} />
      {issues("scale")}
      <NumberField label="Offset" value={channel.offset} onChange={(offset) => patch({ offset })} />
      <CheckField label="Enabled" checked={channel.enabled} onChange={(enabled) => patch({ enabled })} />
    </ConfigForm>
  );
}
