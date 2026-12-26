import type { RouteId } from "../routes/types";
import { sidebarSlots } from "./slots";

export const useSidebarSlotNode = (route: RouteId) => sidebarSlots[route].use();
