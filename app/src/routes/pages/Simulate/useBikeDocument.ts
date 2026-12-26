import { useCallback, useEffect, useState } from "react";

import { copyBike, createBike, listBikes, type Bike, type BikeNaming } from "@/ipc/bikelog";
import { toIpcError } from "@/ipc/ipcError";
import { getBikePhoto, getSimSetup, saveSimSetup, setBikePhoto, type P2, type PhotoFrame, type SetupPx, type SimSetupView } from "@/ipc/simulate";
import { asText, savedValue } from "@/state/savedValue";

/** Pixels per metre of the blank canvas a bike without a photo is drawn on. */
export const BLANK_PPM = 1000;

/** The bike last open. */
const lastBike = savedValue<string | null>("idl1.simulate.bike", null, asText);

/** The bike's side view, with the object URL it is shown from. */
interface Photo {
  url: string;
  w: number;
  h: number;
}

/** The open bike as it stands on the stage, unsaved edits included. */
interface BikeDocument {
  /** What the bike's file holds; `null` until it is read. */
  view: SimSetupView | null;
  /** The drawing; `null` until both axles are placed. */
  setup: SetupPx | null;
  /** The axles clicked so far, before there is a drawing. */
  axles: Record<string, P2>;
  photo: Photo | null;
  /** Drawn on a blank canvas instead of a photo. */
  blank: boolean;
  /** Has edits that aren't saved. */
  dirty: boolean;
}

const NOTHING_OPEN: BikeDocument = { view: null, setup: null, axles: {}, photo: null, blank: false, dirty: false };

function blankFrame(wheelbaseMm: number): PhotoFrame {
  const wheelbase_m = wheelbaseMm / 1000;
  return { rear_axle_px: [450, 800], front_axle_px: [450 + wheelbase_m * BLANK_PPM, 800], wheelbase_m };
}

async function loadPhoto(bikeId: string, file: string): Promise<Photo> {
  const bytes = await getBikePhoto(bikeId, file);
  const type = file.endsWith(".png") ? "image/png" : file.endsWith(".webp") ? "image/webp" : "image/jpeg";
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("the photo didn't load"));
    img.src = url;
  });
  return { url, w: img.naturalWidth, h: img.naturalHeight };
}

/** The library's bikes and the one open on the stage: reading, editing and
 *  saving it. `status` is the last thing that went wrong, or was saved. */
export function useBikeDocument() {
  const [bikes, setBikes] = useState<Bike[]>([]);
  const [bikeId, setBikeId] = useState<string | null>(null);
  const [doc, setDoc] = useState<BikeDocument>(NOTHING_OPEN);
  const [wheelbaseMm, setWheelbaseMm] = useState(1250);
  const [status, setStatus] = useState<string | null>(null);
  const change = useCallback((patch: Partial<BikeDocument>) => setDoc((d) => ({ ...d, ...patch })), []);

  const refreshBikes = useCallback(async () => {
    try {
      const list = await listBikes();
      setBikes(list);
      setBikeId((open) => open ?? list.find((b) => b.bike_id === lastBike.read())?.bike_id ?? list[0]?.bike_id ?? null);
    } catch (e) {
      setStatus(toIpcError(e).message);
    }
  }, []);
  useEffect(() => {
    void refreshBikes();
  }, [refreshBikes]);

  useEffect(() => {
    if (bikeId === null) return;
    let live = true; // false once another bike opens, so a slow read can't land on it
    const show = (patch: Partial<BikeDocument>) => live && change(patch);
    lastBike.write(bikeId);
    setStatus(null);
    setDoc((d) => ({ ...NOTHING_OPEN, view: d.view }));
    void (async () => {
      try {
        const view = await getSimSetup(bikeId, null);
        if (!live) return;
        change({ view });
        setWheelbaseMm(Math.round(view.wheelbase_m * 1000));
        if (view.photo_file !== null) show({ photo: await loadPhoto(bikeId, view.photo_file) });
        if (view.setup !== null) {
          show({ setup: view.setup });
        } else if (view.photo_file === null && view.has_linkage) {
          // The photo tool placed a linkage but there is no photo here yet.
          show({ setup: (await getSimSetup(bikeId, blankFrame(view.wheelbase_m * 1000))).setup, blank: true });
        }
      } catch (e) {
        if (live) setStatus(toIpcError(e).message);
      }
    })();
    return () => {
      live = false;
    };
  }, [bikeId, change]);

  const photoUrl = doc.photo?.url;
  useEffect(() => {
    if (photoUrl === undefined) return;
    return () => URL.revokeObjectURL(photoUrl);
  }, [photoUrl]);

  /** Runs `step` on the open bike and shows why it failed, if it does.
   *  Resolves to whether it went through. */
  async function onOpenBike(step: (bikeId: string) => Promise<void>): Promise<boolean> {
    if (bikeId === null) return false;
    try {
      await step(bikeId);
      return true;
    } catch (e) {
      setStatus(toIpcError(e).message);
      return false;
    }
  }

  /** Copies the photo at `path` to the bike. Its axles need clicking again. */
  const takePhoto = (path: string) =>
    onOpenBike(async (id) => {
      const file = await setBikePhoto(id, path);
      const photo = await loadPhoto(id, file);
      setDoc((d) => ({ ...d, photo, view: d.view && { ...d.view, photo_file: file }, setup: null, blank: false, axles: {} }));
    });

  const startBlank = () =>
    onOpenBike(async (id) => {
      change({ setup: (await getSimSetup(id, blankFrame(wheelbaseMm))).setup, blank: true, dirty: true });
    });

  /** Places the rest of the bike from the two axles and the wheelbase. */
  const confirmAxles = () =>
    onOpenBike(async (id) => {
      const { rear_axle, front_axle } = doc.axles;
      if (!rear_axle || !front_axle) return;
      const { setup } = await getSimSetup(id, { rear_axle_px: rear_axle, front_axle_px: front_axle, wheelbase_m: wheelbaseMm / 1000 });
      if (setup !== null) change({ setup: { ...setup, photo_file: doc.view?.photo_file ?? null }, dirty: true });
    });

  const save = () =>
    onOpenBike(async (id) => {
      if (doc.setup === null) return;
      const photo_file = doc.blank ? null : (doc.view?.photo_file ?? null);
      change({ view: await saveSimSetup(id, { ...doc.setup, photo_file }), dirty: false });
      setStatus("Saved to the bike file.");
    });

  /** Opens another bike, saving this one's edits first. */
  async function openBike(id: string): Promise<void> {
    if (id === bikeId) return;
    if (doc.dirty) await save();
    setBikeId(id);
  }

  async function makeBike(naming: BikeNaming): Promise<void> {
    const made = await createBike(naming);
    await refreshBikes();
    await openBike(made.bike_id);
  }

  /** Copies a bike, as a variant or as another person's. Resolves to its id. */
  async function copyFrom(fromId: string, naming: BikeNaming, kind: "variant" | "copy"): Promise<string> {
    if (fromId === bikeId && doc.dirty) await save();
    const made = await copyBike(fromId, naming, kind);
    await refreshBikes();
    await openBike(made.bike_id);
    return made.bike_id;
  }

  return {
    ...doc,
    bikes,
    bike: bikes.find((b) => b.bike_id === bikeId) ?? null,
    bikeId,
    wheelbaseMm,
    setWheelbaseMm,
    status,
    setStatus,
    setSetup: (setup: SetupPx) => change({ setup, dirty: true }),
    setAxles: (axles: Record<string, P2>) => change({ axles }),
    takePhoto,
    startBlank,
    confirmAxles,
    save,
    openBike,
    makeBike,
    copyFrom,
  };
}
