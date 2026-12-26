import { setWheelSlot, upsertAnalogChannel, upsertDigitalChannel } from "../config/edit";
import { addChannelOptions, newAnalogChannel, newDigitalMarker } from "../config/newChannel";
import { ConfigForm } from "./ConfigForm";
import type { ConfigFormProps } from "./ConfigForm";

/** Turns on a wheel sensor, or adds a channel with no pin yet: its own form
 *  asks for that. */
export default function AddChannelPicker({ config, onConfigChange, onClose }: ConfigFormProps) {
  const choose = (key: string) => {
    if (key === "wheel_front") onConfigChange(setWheelSlot(config, "front", { enabled: true }));
    else if (key === "wheel_rear") onConfigChange(setWheelSlot(config, "rear", { enabled: true }));
    else if (key === "analog") onConfigChange(upsertAnalogChannel(config, newAnalogChannel(config)));
    else if (key === "marker") onConfigChange(upsertDigitalChannel(config, newDigitalMarker(config)));
    onClose();
  };

  return (
    <ConfigForm title="Add channel" closeLabel="Cancel" onClose={onClose}>
      <ul>
        {addChannelOptions(config).map((option) => (
          <li key={option.key}>
            <button type="button" disabled={option.disabledReason !== null} onClick={() => choose(option.key)}>
              {option.label}
            </button>
            {option.disabledReason !== null && <span> ({option.disabledReason})</span>}
          </li>
        ))}
      </ul>
    </ConfigForm>
  );
}
