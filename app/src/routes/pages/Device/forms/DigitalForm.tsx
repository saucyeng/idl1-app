import { removeDigitalChannel, upsertDigitalChannel } from "../config/edit";
import type { DigitalChannel } from "../config/model";
import { CheckField, ConfigForm, Issues, NumberField, PinField, TextField } from "./ConfigForm";
import type { ConfigFormProps } from "./ConfigForm";

/** One digital channel's settings (SPEC §23.3.5), by its `key`. Its kind can't
 *  be changed: only markers can be made here, the other kinds are reserved. */
export default function DigitalForm({ config, channelKey, onConfigChange, onClose }: ConfigFormProps & { channelKey: string }) {
  const index = config.digital.channels.findIndex((c) => c.key === channelKey);
  const channel = config.digital.channels[index];
  if (channel === undefined) return null;

  const issues = (field: string) => <Issues config={config} path={`digital.channels[${index}].${field}`} />;
  const patch = (fields: Partial<DigitalChannel>) => onConfigChange(upsertDigitalChannel(config, { ...channel, ...fields }));
  const remove = () => {
    onConfigChange(removeDigitalChannel(config, channelKey));
    onClose();
  };

  return (
    <ConfigForm title="Digital channel" onClose={onClose} actions={<button type="button" onClick={remove}>Delete</button>}>
      <TextField label="Label" value={channel.label} onChange={(label) => patch({ label })} />
      {issues("label")}
      <p>
        Kind: <strong>{channel.kind}</strong>
      </p>
      {issues("kind")}
      <PinField label="GPIO pin" value={channel.gpio_pin} onChange={(gpio_pin) => patch({ gpio_pin })} />
      {issues("gpio_pin")}
      <CheckField label="Active low" checked={channel.active_low} onChange={(active_low) => patch({ active_low })} />
      <NumberField label="Debounce (ms)" min={0} value={channel.debounce_ms} onChange={(debounce_ms) => patch({ debounce_ms })} />
      {issues("debounce_ms")}
      <CheckField label="Enabled" checked={channel.enabled} onChange={(enabled) => patch({ enabled })} />
    </ConfigForm>
  );
}
