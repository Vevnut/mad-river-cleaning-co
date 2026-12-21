import { useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { upkeepState, type UpkeepTask } from "@shared/upkeep";
import { businessDate } from "@/lib/format";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { UpkeepBadge, lastDoneText } from "@/components/properties/upkeep-card";

type Upkeep = { hasHotTub: boolean; tasks: UpkeepTask[]; lastDone: Record<string, string> };
type Activity = { upkeep: { task: string }[] };

/** The house's deep-cleaning tasks and when each was last done, so the office sees on a job what the cleaner sees. */
export function useDeepClean(propertyId: number | undefined) {
  const { data } = useQuery<Upkeep>({ queryKey: [`/api/properties/${propertyId}/upkeep`], enabled: !!propertyId });
  const today = businessDate();
  const tasks = data?.tasks ?? [];
  const stateOf = (t: UpkeepTask) => upkeepState(data?.lastDone[t.key], today, t.dueDays);
  const due = tasks.filter(t => t.kind === "deep" && ["due", "never"].includes(stateOf(t)));
  return { data, tasks, today, stateOf, due };
}

export function JobDeepClean({ jobId, propertyId }: { jobId: number; propertyId: number }) {
  const { data, tasks, today, stateOf, due } = useDeepClean(propertyId);
  const { data: activity } = useQuery<Activity>({ queryKey: [`/api/jobs/${jobId}/cleaner-activity`], staleTime: 30_000 });
  if (!data || !tasks.length) return null;
  const onJob = new Set(activity?.upkeep.map(u => u.task));
  const deep = tasks.filter(t => t.kind === "deep").length;
  return <Card data-testid="card-job-deep-clean">
    <CardHeader className="pb-3">
      <CardTitle className="text-base flex items-center gap-2"><Sparkles className="h-4 w-4 text-primary" />Deep cleaning
        <span className="text-sm font-normal text-muted-foreground">· {due.length ? `${due.length} of ${deep} due` : "all up to date"}</span></CardTitle>
      <p className="text-xs text-muted-foreground">What the cleaner sees on this job. Log office work on the property page.</p>
    </CardHeader>
    <CardContent>
      <ul className="divide-y text-sm">
        {tasks.map(t => <li key={t.key} className="flex flex-wrap items-center gap-2 py-1.5" data-testid={`job-deep-task-${t.key}`}>
          <span className="min-w-0 flex-1">{t.label}<span className="block text-xs text-muted-foreground">{lastDoneText(data.lastDone[t.key], today)}</span></span>
          {onJob.has(t.key)
            ? <Badge variant="outline" className="bg-status-completed-bg text-status-completed border-transparent">Done on this job</Badge>
            : <UpkeepBadge state={stateOf(t)} />}
        </li>)}
      </ul>
    </CardContent>
  </Card>;
}
