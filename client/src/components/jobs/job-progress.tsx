import type { Job, ServiceChecklist } from "@shared/schema";
import { clockTime, elapsed } from "@/lib/cleaner";

// How a job went, for the office: when it started and finished, how long it took, who ticked
// what and when, and the inspection grade. Used on the job page and the Scheduling popover.

/** "Started 9:02 AM · finished 11:40 AM · 2 hr 38 min", or null before it starts. */
export function timingLine(job: Pick<Job, "startedAt" | "completedAt">) {
  if (!job.startedAt) return null;
  return `Started ${clockTime(job.startedAt)}${job.completedAt ? ` · finished ${clockTime(job.completedAt)} · ${elapsed(job.startedAt, job.completedAt)}` : " · still going"}`;
}

/** "10:42 AM · ann" for a ticked item. */
export const tickedLine = (item: Pick<ServiceChecklist, "completedAt" | "completedBy">) =>
  item.completedAt ? `${clockTime(item.completedAt)}${item.completedBy ? ` · ${item.completedBy.split("@")[0]}` : ""}` : "";

/** Share of inspected items that passed, or null when nothing has been inspected. */
export function grade(items: Pick<ServiceChecklist, "inspectionPassed">[]) {
  const inspected = items.filter(i => i.inspectionPassed != null);
  if (!inspected.length) return null;
  const passed = inspected.filter(i => i.inspectionPassed === 1).length;
  return { passed, inspected: inspected.length, percent: Math.round((100 * passed) / inspected.length) };
}
