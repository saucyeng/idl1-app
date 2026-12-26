import type { CSSProperties } from "react";

import type { OutputRegister } from "../../../../state/theme";

/** How the notebook's output is set: `paper` is prose in the sans face at a
 *  readable measure; `studio` is mono and as wide as the panel. */
export const registerStyle = (register: OutputRegister): CSSProperties =>
  register === "paper" ? { fontFamily: "var(--font-sans)", maxWidth: "72ch", marginInline: "auto" } : { fontFamily: "var(--font-mono)" };
