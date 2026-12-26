import { useEffect, useState } from "react";

import { firmwareCatalog } from "../../../ipc/device";
import { prefsStore } from "../../../state/prefs";
import { catalogVerdict, type CatalogVerdict } from "../Settings/firmwareCatalog";
import { effectiveRepo } from "../Settings/FirmwareSection";

/** What the firmware catalog says about a logger running `version`: checked
 *  once per version, and again when the channel or repository changes. Null
 *  until known, and when the check fails. */
export function useFirmwareVerdict(version: string | null): CatalogVerdict | null {
  const { firmware_repo, firmware_channel: channel } = prefsStore.use().ui;
  const firmwareRepo = effectiveRepo(firmware_repo);
  const [verdict, setVerdict] = useState<CatalogVerdict | null>(null);
  useEffect(() => {
    setVerdict(null);
    if (!version) return;
    let live = true;
    firmwareCatalog(firmwareRepo, channel)
      .then((releases) => live && setVerdict(catalogVerdict({ firmwareRepo, channel, deviceVersion: version, releases })))
      .catch(() => {}); // the tile stays neutral
    return () => {
      live = false;
    };
  }, [version, firmwareRepo, channel]);
  return verdict;
}
