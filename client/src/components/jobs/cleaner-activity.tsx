import { useQuery } from "@tanstack/react-query";
import { CalendarOff, MessageSquareWarning } from "lucide-react";
import { formatDate } from "@/lib/format";
import { clockTime, elapsed } from "@/lib/cleaner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Activity = { startedAt: string | null; completedAt: string | null; upkeep: { task: string; label: string; doneOn: string; createdBy: string }[] };
export type TimeOff = { id: number; startDate: string; endDate: string; note: string; staffId: number | null; subcontractorId: number | null; name: string };
const when = (iso: string) => `${new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}, ${clockTime(iso)}`;
/** On the office job page: when the cleaner started and finished, and deep-cleaning ticked. */
export function CleanerActivity({ jobId }: { jobId: number }) {
  const { data } = useQuery<Activity>({ queryKey: [`/api/jobs/${jobId}/cleaner-activity`], staleTime: 30_000, refetchOnWindowFocus: true });
  if (!data || (!data.startedAt && !data.upkeep.length)) return null;
  return <Card data-testid="card-cleaner-activity">
    <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><MessageSquareWarning className="h-4 w-4 text-muted-foreground" />Cleaner</CardTitle></CardHeader>
    <CardContent className="space-y-3 text-sm">
      {data.startedAt && <p>Started {when(data.startedAt)}{data.completedAt && ` · finished ${clockTime(data.completedAt)} · ${elapsed(data.startedAt, data.completedAt)} on site`}</p>}
      {data.upkeep.length > 0 && <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Deep cleaning ticked on this job</p>
        <ul className="mt-1 list-disc pl-5">{data.upkeep.map((u, n) => <li key={n}>{u.label} <span className="text-muted-foreground">· {formatDate(u.doneOn)}</span></li>)}</ul>
      </div>}
    </CardContent>
  </Card>;
}

/** Everyone's time off overlapping a date range. */
export function useTimeOff(from?: string, to?: string) {
  const qs = new URLSearchParams({ ...(from && { from }), ...(to && { to }) }).toString();
  return useQuery<TimeOff[]>({ queryKey: [`/api/time-off${qs ? `?${qs}` : ""}`], staleTime: 60_000 });
}
/** Is this staff member / subcontractor off on that day? */
export const isOff = (list: TimeOff[], day: string, who: { staffId?: number | null; subcontractorId?: number | null }) =>
  list.find(t => t.startDate <= day && t.endDate >= day && ((who.staffId != null && t.staffId === who.staffId) || (who.subcontractorId != null && t.subcontractorId === who.subcontractorId)));

const range = (t: TimeOff) => (t.startDate === t.endDate ? formatDate(t.startDate) : `${formatDate(t.startDate)} – ${formatDate(t.endDate)}`);

/** On the dashboard: cleaners' time off in the next 30 days. Hidden when there's none. */
export function TimeOffCard({ today }: { today: string }) {
  const to = new Date(Date.parse(`${today}T12:00:00Z`) + 30 * 864e5).toISOString().slice(0, 10);
  const { data = [] } = useTimeOff(today, to);
  if (!data.length) return null;
  return <Card data-testid="card-time-off">
    <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><CalendarOff className="h-4 w-4 text-muted-foreground" />Cleaners off · next 30 days</CardTitle></CardHeader>
    <CardContent className="space-y-1 text-sm">
      {data.slice(0, 10).map(t => <div key={t.id} className="flex flex-wrap items-baseline justify-between gap-2 border-b py-1.5 last:border-0">
        <span className="font-medium">{t.name}</span>
        <span className="text-muted-foreground">{range(t)}{t.note && ` · ${t.note}`}</span>
      </div>)}
      {data.length > 10 && <p className="text-xs text-muted-foreground">And {data.length - 10} more.</p>}
    </CardContent>
  </Card>;
}
