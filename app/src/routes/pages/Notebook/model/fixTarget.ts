/** Which cell a chart's "Fix" button opens: the chart itself, or the math cell of the definition
 *  that failed, which is where the mistake is. */

/** Resolves the cell id "Fix" should open. */
export function fixTargetCellId(input: {
  /** This chart's own cell id. */
  cellId: string;
  /** The name of the definition this chart's binding could not resolve, or
   *  `null` when the failure is the cell's own code (a sandbox error, or no
   *  specific unresolved name at all). */
  failedDefinitionName: string | null;
  /** `model/graphModel.ts`'s `definitionCellIds` — every declared
   *  definition's own cell, by name. */
  definitionCellIds: ReadonlyMap<string, string>;
}): string {
  if (input.failedDefinitionName !== null) {
    const declaringCellId = input.definitionCellIds.get(input.failedDefinitionName);
    if (declaringCellId !== undefined) return declaringCellId;
  }
  return input.cellId;
}
