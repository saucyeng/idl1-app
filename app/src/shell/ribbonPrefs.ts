import { asBoolean, savedStore, savedValue } from "../state/savedValue";

/** Whether the ribbon shows its occasional commands as small buttons instead
 *  of behind the core buttons' chevrons. */
export const showOccasional = savedStore(savedValue("idl1.ribbon.showOccasional.v1", false, asBoolean));

export const readShowOccasional = showOccasional.get;
export const subscribeShowOccasional = showOccasional.subscribe;
