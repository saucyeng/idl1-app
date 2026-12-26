import { useEffect, useState } from "react";

import { listMathBuiltins } from "../../../../ipc/workbook";
import { setBuiltinDocs } from "../editor/builtinDocs";
import { diffFunctionCatalog, type FunctionCatalogMismatch } from "../model/functionCatalog";

/** Gives the code editor the engine's function reference, and returns where
 *  the one the app was built with disagrees. */
export function useMathBuiltins(): readonly FunctionCatalogMismatch[] {
  const [mismatches, setMismatches] = useState<readonly FunctionCatalogMismatch[]>([]);
  useEffect(() => {
    let stale = false;
    void listMathBuiltins().then((builtins) => {
      if (stale) return;
      setBuiltinDocs(builtins);
      setMismatches(diffFunctionCatalog(builtins));
    });
    return () => {
      stale = true;
    };
  }, []);
  return mismatches;
}
