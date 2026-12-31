import type { StyleDef } from "../engine/style.ts";
import { inkNoir } from "./ink-noir/index.ts";
import { chalkVector } from "./chalk-vector/index.ts";
import { stickDeadpan } from "./stick-deadpan/index.ts";

export const STYLES: StyleDef[] = [inkNoir, chalkVector, stickDeadpan];
export const getStyle = (id: string): StyleDef => {
  const s = STYLES.find((x) => x.id === id);
  if (!s) throw new Error(`unknown style "${id}"; use one of ${STYLES.map((x) => x.id).join(", ")}`);
  return s;
};
