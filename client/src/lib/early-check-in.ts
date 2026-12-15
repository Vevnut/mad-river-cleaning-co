import { useQuery } from "@tanstack/react-query";
import type { Job, Stay } from "@shared/schema";
import { earlyCheckIn } from "@shared/early-check-in";

/** Early check-ins for jobs on the schedule. Warnings only matter while the job is still to do. */
export function useEarlyCheckIn() {
  const { data: stays = [] } = useQuery<Stay[]>({ queryKey: ["/api/stays"] });
  return (job: Job) => {
    const e = earlyCheckIn(job, stays);
    return e && { ...e, overlaps: e.overlaps && (job.status === "scheduled" || job.status === "in_progress") };
  };
}
