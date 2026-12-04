/**
 * Deep-cleaning tasks and hot tub drains tracked per property.
 *
 * The office edits the task list (Settings → Deep cleaning) and can switch tasks off or add
 * extras for one house; the list lives in the upkeep_tasks table. The lists below are only the
 * starting set that migration 19 copied into it. Keys are stored with every log entry: a label
 * can change freely, but a key is never changed or reused.
 */
export const UPKEEP_DUE_DAYS = 30;

/** A task as the app sends it. `kind` "hot_tub" is the drain, shown only where there's a hot tub. */
export type UpkeepTask = { key: string; label: string; area: string; dueDays: number; kind: "deep" | "hot_tub"; houseOnly?: boolean };

type Seed = { key: string; label: string; area: string };
export const DEEP_CLEAN_TASKS: Seed[] = [
  { key: "blankets", label: "Wash blankets/couch throws", area: "Laundry" },
  { key: "comforters", label: "Wash bed comforters and decorative pillowcases", area: "Laundry" },
  { key: "area_rugs", label: "Wash small washable area rugs", area: "Laundry" },
  { key: "cabinets_inside", label: "Vacuum interior of kitchen cabinets", area: "Kitchen" },
  { key: "cabinets_outside", label: "Clean exterior of kitchen cabinets", area: "Kitchen" },
  { key: "backsplash", label: "Clean kitchen backsplash/tile/grout", area: "Kitchen" },
  { key: "filters", label: "Dishwasher filter & hood fan grease filters", area: "Kitchen" },
  { key: "trash_cans", label: "Clean kitchen/bathroom trash cans", area: "Kitchen & bath" },
  { key: "showers", label: "Deep clean showers/bathtubs/walls/tile/grout", area: "Bathrooms" },
  { key: "closets", label: "Vacuum closets", area: "Bedrooms" },
  { key: "drawers", label: "Vacuum dresser drawers/nightstands", area: "Bedrooms" },
  { key: "scuffs", label: "Scuff marks on walls/stairwells", area: "All areas" },
  { key: "mop", label: "Entire home mop", area: "All areas" },
  { key: "cushions", label: "Vacuum underneath couch/chair cushions", area: "All areas" },
  { key: "vents", label: "Vacuum floor vents", area: "All areas" },
];
export const HOT_TUB_DRAIN: Seed = { key: "hot_tub_drain", label: "Full drain & refill of hot tub", area: "Hot tub" };

/** Whole days from one YYYY-MM-DD date to another. */
export function daysBetween(from: string, to: string) {
  return Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
}

export type UpkeepState = "never" | "due" | "soon" | "ok";
/** Due once `dueDays` have passed since it was last done; "soon" in the last week (or last quarter of a short cycle). */
export function upkeepState(lastDone: string | null | undefined, today: string, dueDays = UPKEEP_DUE_DAYS): UpkeepState {
  if (!lastDone) return "never";
  const age = daysBetween(lastDone, today);
  return age >= dueDays ? "due" : age >= dueDays - Math.min(7, Math.ceil(dueDays / 4)) ? "soon" : "ok";
}

/** "Every 30 days", "Every week", "Every 3 months"… for a due interval in days. */
export function everyText(days: number) {
  if (days === 1) return "Every day";
  if (days === 7) return "Every week";
  if (days % 30 === 0 && days >= 60) return `Every ${days / 30} months`;
  if (days % 7 === 0 && days <= 56) return `Every ${days / 7} weeks`;
  return `Every ${days} days`;
}
