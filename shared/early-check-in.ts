/**
 * Guests arriving early at the house on a job's day: the earliest early check-in time among that
 * day's stays there (canceled ones ignored), and whether the job (start + length) runs past it.
 */
type StayLike = { propertyId: number; checkInDate: string; checkInTime?: string | null; status: string };
type JobLike = { propertyId: number; scheduledDate: string; scheduledTime: string; durationMinutes: number; earlyCheckInTime?: string | null };
const minutes = (t: string) => { const m = /^(\d{1,2}):(\d{2})/.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

export function earlyCheckIn(job: JobLike, stays: StayLike[]): { time: string; overlaps: boolean } | null {
  // The job's own early check-in wins; otherwise an arriving stay's (older way of entering it).
  const times = job.earlyCheckInTime ? [job.earlyCheckInTime] : stays.filter(s => s.propertyId === job.propertyId && s.checkInDate === job.scheduledDate && s.checkInTime && s.status !== "canceled")
    .map(s => s.checkInTime!).sort();
  if (!times.length) return null;
  const arrive = minutes(times[0]), start = minutes(job.scheduledTime);
  return { time: times[0], overlaps: arrive != null && start != null && start + job.durationMinutes > arrive };
}
