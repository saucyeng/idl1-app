import { useState } from "react";

import { clearHrm, setHrm } from "../config/edit";
import { BLE_ADDRESS_RE } from "../config/validate";
import { useScan } from "../useScan";
import { CheckField, ConfigForm, Issues, TextField } from "./ConfigForm";
import type { ConfigFormProps } from "./ConfigForm";
import { filterHrmCandidates, hiddenByFilterCount } from "./hrmFilter";

/** The heart-rate strap (SPEC §23.3.6): search for one nearby, or type its
 *  address. Where the system gives a device another kind of id than its
 *  address, picking it shows as an invalid address rather than being changed. */
export default function HrmForm({ config, onConfigChange, onClose }: ConfigFormProps) {
  const [scan, startScan] = useScan();
  const [showAll, setShowAll] = useState(false);
  const shown = filterHrmCandidates(scan.found, showAll);
  const hidden = hiddenByFilterCount(scan.found, showAll);
  const hrm = config.heart_rate_monitor ?? { enabled: false, device_address: "", device_name: "" };
  const patch = (fields: Partial<typeof hrm>) => onConfigChange(setHrm(config, fields));

  return (
    <ConfigForm
      title="Heart rate monitor"
      onClose={onClose}
      actions={<button type="button" onClick={() => onConfigChange(clearHrm(config))}>Forget</button>}
    >
      <CheckField label="Enabled" checked={hrm.enabled} onChange={(enabled) => patch({ enabled })} />

      <button type="button" onClick={startScan} disabled={scan.scanning}>
        {scan.scanning ? "Searching…" : "Search nearby"}
      </button>
      {scan.error !== null && <p role="alert">{scan.error}</p>}
      {scan.found.length > 0 && <CheckField label="Show all devices" checked={showAll} onChange={setShowAll} />}
      {shown.length > 0 && (
        <ul>
          {shown.map((device) => (
            <li key={device.device_id}>
              {device.name || device.device_id} ({device.rssi_dbm} dBm){" "}
              <button type="button" onClick={() => patch({ enabled: true, device_address: device.device_id, device_name: device.name })}>
                Select
              </button>
            </li>
          ))}
        </ul>
      )}
      {!scan.scanning && hidden > 0 && shown.length === 0 && (
        <p role="status">
          {hidden} device{hidden === 1 ? "" : "s"} found, none look like heart-rate straps. Try &quot;Show all devices&quot;.
        </p>
      )}

      <TextField label="Device address" value={hrm.device_address} onChange={(address) => patch({ device_address: address.toUpperCase() })} />
      {hrm.device_address !== "" && !BLE_ADDRESS_RE.test(hrm.device_address) && (
        <p className="device-form__issues">Not a valid BLE address (6 uppercase hex bytes, colon-separated, e.g. AA:BB:CC:DD:EE:FF)</p>
      )}
      <Issues config={config} path="heart_rate_monitor.device_address" />
      <TextField label="Device name" value={hrm.device_name} onChange={(device_name) => patch({ device_name })} />
      <p>Logs HR_BPM (channel 22) and HR_RR (channel 23) while enabled (SPEC §8).</p>
    </ConfigForm>
  );
}
