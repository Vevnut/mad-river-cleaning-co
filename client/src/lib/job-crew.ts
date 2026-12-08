import { useQuery } from "@tanstack/react-query";
import type { Job, Staff } from "@shared/schema";
import type { JobAssignment } from "@shared/subcontractors";

type Assignment = NonNullable<JobAssignment>;

/** Who's on each job: the staff member, the subcontractor, or both. */
export function useJobCrew() {
  const { data: staffList = [] } = useQuery<Staff[]>({ queryKey: ["/api/staff"] });
  const { data: assignments = [] } = useQuery<Assignment[]>({ queryKey: ["/api/job-subcontractors"] });
  const subByJob = new Map(assignments.map(a => [a.jobId, a]));
  const staffOf = (job: Pick<Job, "assignedStaffId">) => staffList.find(s => s.id === job.assignedStaffId);
  const subOf = (job: Pick<Job, "id">) => subByJob.get(job.id);
  const crewName = (job: Pick<Job, "id" | "assignedStaffId">) => {
    const names = [staffOf(job)?.name, subOf(job) && `${subOf(job)!.subcontractorName} (sub)`].filter(Boolean);
    return names.length ? names.join(" + ") : "Unassigned";
  };
  /** The cleaner's color ("#rrggbb"): the staff member's, else the subcontractor's; null when none. */
  const colorOf = (job: Pick<Job, "id" | "assignedStaffId">) =>
    [staffOf(job)?.colorTag, subOf(job)?.subcontractorColor].find(c => typeof c === "string" && /^#[0-9a-fA-F]{6}$/.test(c)) ?? null;
  /** "MS" for Maya Smith (the first person on the job), "?" when nobody is. */
  const initialsOf = (job: Pick<Job, "id" | "assignedStaffId">) => {
    const name = staffOf(job)?.name ?? subOf(job)?.subcontractorName ?? "";
    const parts = name.trim().split(/\s+/).filter(Boolean);
    return parts.length ? (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase() : "?";
  };
  /** Filter value: "all", a staff id, or "sub:<id>". */
  const matches = (job: Pick<Job, "id" | "assignedStaffId">, filter: string) =>
    filter === "all" || (filter.startsWith("sub:") ? String(subOf(job)?.subcontractorId) === filter.slice(4) : String(job.assignedStaffId) === filter);
  return { staffOf, subOf, crewName, colorOf, initialsOf, matches };
}

export const refreshJobCrew = (qc: { invalidateQueries: (o: { queryKey: unknown[] }) => unknown }) =>
  qc.invalidateQueries({ queryKey: ["/api/job-subcontractors"] });
