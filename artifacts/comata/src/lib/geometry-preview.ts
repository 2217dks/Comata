import type { ComataElement } from "./notebook";
export type GeometryPatch = Partial<Pick<ComataElement, "x" | "y" | "w" | "h" | "rotation">>;
export function commitGeometry(
  patches: ReadonlyMap<string, GeometryPatch>,
  transaction: (fn: () => void) => void,
  patch: (id: string, value: GeometryPatch) => void,
) {
  if (patches.size) transaction(() => patches.forEach((value, id) => patch(id, value)));
}
