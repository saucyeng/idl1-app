/** The app's top-level tabs. No nested routing: a flat tab switch is enough and needs no routing library. */
export type RouteId = "notebook" | "device" | "data" | "simulate" | "settings";

/** Tab order, also the shell's bottom-bar/top-bar order. */
export const ROUTES: readonly { id: RouteId; label: string }[] = [
  { id: "device", label: "Device" },
  { id: "data", label: "Data" },
  { id: "notebook", label: "Notebook" },
  // after the notebook (docs/specs/drivetrain-sim.md §7)
  { id: "simulate", label: "Simulate" },
  { id: "settings", label: "Settings" },
];
