import { useEffect, useState } from "react";

import { useCatalogRevision } from "../../../state/catalogRevision";
import { describeLibraryError } from "../../../state/libraryErrors";

/** Something asked of the library: still coming, here, or why not. */
export type Fetched<T> = { status: "loading" } | { status: "ready"; value: T } | { status: "error"; text: string };

/** One of the library's lists, read again whenever the library changes; the
 *  last one stays up meanwhile. `list` must be the same function each render. */
export function useCatalogList<T>(list: () => Promise<T>): Fetched<T> {
  const [state, setState] = useState<Fetched<T>>({ status: "loading" });
  const catalogRev = useCatalogRevision();
  useEffect(() => {
    let live = true;
    list()
      .then((value) => live && setState({ status: "ready", value }))
      .catch((e: unknown) => live && setState({ status: "error", text: describeLibraryError(e) }));
    return () => {
      live = false;
    };
  }, [list, catalogRev]);
  return state;
}
