import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { CalendarOff, CheckCircle2, MessageSquare, MessageSquareWarning, Undo2 } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { formatDate } from "@/lib/format";
import { clockTime, elapsed } from "@/lib/cleaner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type Issue = {
  id: number; jobId: number; body: string; createdAt: string; createdByName: string; resolvedAt: string | null; resolvedBy: string | null;
  fromOffice: boolean; seenAt: string | null; propertyName?: string; scheduledDate?: string;
};
type Activity = { startedAt: string | null; completedAt: string | null; hasCleaner: boolean; issues: Issue[]; upkeep: { task: string; label: string; doneOn: string; createdBy: string }[] };
export type TimeOff = { id: number; startDate: string; endDate: string; note: string; staffId: number | null; subcontractorId: number | null; name: string };
const when = (iso: string) => `${new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" })}, ${clockTime(iso)}`;
const refresh = () => queryClient.invalidateQueries({ predicate: q => /job-issues|cleaner-activity|upkeep/.test(String(q.queryKey[0])) });

function useResolve() {
  const { toast } = useToast();
  return useMutation({
    mutationFn: async ({ id, resolved }: { id: number; resolved: boolean }) => apiRequest("PATCH", `/api/job-issues/${id}`, { resolved }),
    onSuccess: refresh,
    onError: (e: Error) => toast({ title: "Couldn't update", description: e.message, variant: "destructive" }),
  });
}

/** Reply box: the cleaner sees it on the job, with a "new message" badge until they open it. */
function Reply({ jobId }: { jobId: number }) {
  const { toast } = useToast();
  const [text, setText] = useState("");
  const send = useMutation({
    mutationFn: async () => apiRequest("POST", `/api/jobs/${jobId}/messages`, { body: text }),
    onSuccess: () => { setText(""); refresh(); toast({ title: "Sent to the cleaner", description: "They'll see it on this job." }); },
    onError: (e: Error) => toast({ title: "Couldn't send", description: e.message, variant: "destructive" }),
  });
  return <div className="space-y-2">
    <Textarea rows={2} maxLength={2000} value={text} onChange={e => setText(e.target.value)} placeholder="Message the cleaner about this job…" aria-label="Message the cleaner" data-testid="input-office-message" />
    <Button size="sm" disabled={send.isPending || !text.trim()} onClick={() => send.mutate()} data-testid="button-office-send-message">{send.isPending ? "Sending…" : "Send to cleaner"}</Button>
  </div>;
}

/** On the office job page: when the cleaner started and finished, messages both ways, and deep-cleaning ticked. */
export function CleanerActivity({ jobId }: { jobId: number }) {
  const { data } = useQuery<Activity>({ queryKey: [`/api/jobs/${jobId}/cleaner-activity`], staleTime: 30_000, refetchOnWindowFocus: true });
  const resolve = useResolve();
  if (!data || (!data.hasCleaner && !data.startedAt && !data.issues.length && !data.upkeep.length)) return null;
  const open = data.issues.filter(i => !i.fromOffice && !i.resolvedAt).length;
  return <Card className={open ? "border-status-partial/50" : undefined} data-testid="card-cleaner-activity">
    <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><MessageSquareWarning className="h-4 w-4 text-muted-foreground" />Cleaner{open ? ` · ${open} open message${open === 1 ? "" : "s"}` : ""}</CardTitle></CardHeader>
    <CardContent className="space-y-3 text-sm">
      {data.startedAt && <p>Started {when(data.startedAt)}{data.completedAt && ` · finished ${clockTime(data.completedAt)} · ${elapsed(data.startedAt, data.completedAt)} on site`}</p>}
      {data.issues.map(i => i.fromOffice
        ? <div key={i.id} className="ml-8 rounded-md border border-primary/30 bg-primary/5 p-3" data-testid={`office-message-${i.id}`}>
            <p className="whitespace-pre-wrap">{i.body}</p>
            <p className="mt-1 text-xs text-muted-foreground">You ({i.resolvedBy ?? i.createdByName}) · {when(i.createdAt)} · {i.seenAt ? `seen ${when(i.seenAt)}` : "not seen yet"}</p>
          </div>
        : <div key={i.id} className={`mr-8 rounded-md border p-3 ${i.resolvedAt ? "opacity-70" : ""}`}>
            <p className="whitespace-pre-wrap">{i.body}</p>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <span>{i.createdByName} · {when(i.createdAt)}{i.resolvedAt && ` · handled by ${i.resolvedBy}`}</span>
              {i.resolvedAt
                ? <Button size="sm" variant="ghost" className="h-8 gap-1" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: i.id, resolved: false })}><Undo2 className="h-3.5 w-3.5" />Reopen</Button>
                : <Button size="sm" variant="outline" className="h-8 gap-1" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: i.id, resolved: true })}><CheckCircle2 className="h-3.5 w-3.5" />Mark handled</Button>}
            </div>
          </div>)}
      {data.hasCleaner && <Reply jobId={jobId} />}
      {data.upkeep.length > 0 && <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Deep cleaning ticked on this job</p>
        <ul className="mt-1 list-disc pl-5">{data.upkeep.map((u, n) => <li key={n}>{u.label} <span className="text-muted-foreground">· {formatDate(u.doneOn)}</span></li>)}</ul>
      </div>}
    </CardContent>
  </Card>;
}

/** On the dashboard: open messages from cleaners. Hidden when there are none. */
export function CleanerMessagesCard() {
  const { data = [] } = useQuery<Issue[]>({ queryKey: ["/api/job-issues"], staleTime: 60_000, refetchOnWindowFocus: true, refetchInterval: 5 * 60_000 });
  const resolve = useResolve();
  if (!data.length) return null;
  return <Card className="border-status-partial/50" data-testid="card-cleaner-messages">
    <CardHeader className="pb-3"><CardTitle className="text-base flex items-center gap-2"><MessageSquareWarning className="h-4 w-4 text-status-partial" />Messages from cleaners · {data.length}</CardTitle></CardHeader>
    <CardContent className="space-y-2 text-sm">
      {data.slice(0, 8).map(i => <div key={i.id} className="flex flex-wrap items-start gap-3 rounded-md border p-3">
        <div className="min-w-0 flex-1">
          <Link href={`/jobs/${i.jobId}`} className="font-medium hover:underline">{i.propertyName}{i.scheduledDate && ` · ${formatDate(i.scheduledDate)}`}</Link>
          <p className="whitespace-pre-wrap line-clamp-3">{i.body}</p>
          <p className="text-xs text-muted-foreground">{i.createdByName} · {when(i.createdAt)}</p>
        </div>
        <div className="flex gap-2">
          <Button asChild size="sm" variant="ghost" className="h-8 gap-1"><Link href={`/jobs/${i.jobId}`}><MessageSquare className="h-3.5 w-3.5" />Reply</Link></Button>
          <Button size="sm" variant="outline" className="h-8 gap-1" disabled={resolve.isPending} onClick={() => resolve.mutate({ id: i.id, resolved: true })}><CheckCircle2 className="h-3.5 w-3.5" />Handled</Button>
        </div>
      </div>)}
      {data.length > 8 && <p className="text-xs text-muted-foreground">And {data.length - 8} more. Open each job to see them.</p>}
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
