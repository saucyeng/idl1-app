import { createStore } from "../state/createStore";
import { NO_EVAL_SUMMARY, type EvalSummary } from "../state/evalSummary";

/** The open notebook's evaluation counts, for the status bar. The page
 *  publishes on every render; only a changed count notifies. */
const evalSummary = createStore<EvalSummary>(
  NO_EVAL_SUMMARY,
  (a, b) => a.done === b.done && a.working === b.working && a.error === b.error && a.blocked === b.blocked,
);

/** Publishes the notebook's current counts. */
export const publishEvalSummary = evalSummary.set;

/** Clears the counts, for a page that is unmounting. */
export const clearEvalSummary = () => evalSummary.set(NO_EVAL_SUMMARY);

/** The current counts. */
export const useEvalSummary = () => evalSummary.use();

/** How many times the status bar has asked for the maths map. A count, not a
 *  flag, so asking twice is two requests and nobody has to reset it. */
const openMathsRequests = createStore(0);

/** Asks the notebook to open the maths map. */
export const requestOpenMaths = () => openMathsRequests.set(openMathsRequests.get() + 1);

/** The request count, for the notebook to react to a change in. */
export const useOpenMathsRequests = () => openMathsRequests.use();
