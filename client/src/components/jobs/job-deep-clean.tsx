import { useMutation, useQuery } from "@tanstack/react-query";
import { Sparkles } from "lucide-react";
import { upkeepState, type UpkeepTask } from "@shared/upkeep";
import { businessDate } from "@/lib/format";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { UpkeepBadge, lastDoneText } from "@/components/properties/upkeep-card";

type Upkeep = { hasHotTub: boolean; tasks: UpkeepTask[]; lastDone: Record<string, string> };
type Activity = { upkeep: { task: string }[]; priority: string[] };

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
  const activityKey = [`/api/jobs/${jobId}/cleaner-activity`];
  const { data: activity } = useQuery<Activity>({ queryKey: activityKey, staleTime: 30_000 });
  const { toast } = useToast();
  const setPriority = useMutation({
    mutationFn: async (body: { task: string; priority: boolean }) => apiRequest("PUT", `/api/job-upkeep-priority/${jobId}`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: activityKey }),
    onError: (e: Error) => toast({ title: "Couldn't save the priority", description: e.message, variant: "destructive" }),
  });
  if (!data || !tasks.length) return null;
  const priority = new Set(activity?.priority);
  const onJob = new Set(activity?.upkeep.map(u => u.task));
  const deep = tasks.filter(t => t.kind === "deep").length;
  return <Card data-testid="card-job-deep-clean">
    <CardHeader className="pb-3">
      <CardTitle className="text-base flex items-center gap-2"><Sparkles className="h-4 w-4 text-primary" />Deep cleaning
        <span className="text-sm font-normal text-muted-foreground">· {due.length ? `${due.length} of ${deep} due` : "all up to date"}{priority.size ? ` · ${priority.size} priority` : ""}</span></CardTitle>
      <p className="text-xs text-muted-foreground">What the cleaner sees on this job. Tick Priority for what they should do first; the rest stay optional. Log office work on the property page.</p>
    </CardHeader>
    <CardContent>
      <ul className="divide-y text-sm">
        {tasks.map(t => <li key={t.key} className="flex flex-wrap items-center gap-2 py-1.5" data-testid={`job-deep-task-${t.key}`}>
          <span className="min-w-0 flex-1">{t.label}<span className="block text-xs text-muted-foreground">{lastDoneText(data.lastDone[t.key], today)}</span></span>
          {t.kind === "deep" && <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Checkbox checked={priority.has(t.key)} disabled={setPriority.isPending} aria-label={`Priority: ${t.label}`}
              onCheckedChange={v => setPriority.mutate({ task: t.key, priority: v === true })} data-testid={`checkbox-priority-${t.key}`} />Priority</label>}
          {onJob.has(t.key)
            ? <Badge variant="outline" className="bg-status-completed-bg text-status-completed border-transparent">Done on this job</Badge>
            : <UpkeepBadge state={stateOf(t)} />}
        </li>)}
      </ul>
    </CardContent>
  </Card>;
}
