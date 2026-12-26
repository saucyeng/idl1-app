import { createStore } from "./createStore";

const measure = () => (typeof window === "undefined" ? 1200 : window.innerWidth);

/** The window's width, CSS px. Read what it decides, not the width itself, so
 *  a drag re-renders only when that changes: `windowWidth.use(resolveLayout)`. */
export const windowWidth = createStore(measure());

if (typeof window !== "undefined") window.addEventListener?.("resize", () => windowWidth.set(measure()));
