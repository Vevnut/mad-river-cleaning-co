import { useMutation, useQuery } from "@tanstack/react-query";
import { useJobCrew } from "@/lib/job-crew";
import { Link, useLocation } from "wouter";
import { Play, CheckCircle2, Ban, ExternalLink, Clock, User, Home, Receipt, Check, ListChecks } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/status-badge";
import type { Job, Property, ServiceChecklist } from "@shared/schema";
import { formatMoney, formatDate } from "@/lib/format";
import { DeleteJobButton } from "@/components/jobs/delete-job-button";
import { grade, tickedLine, timingLine } from "@/components/jobs/job-progress";
import { useEarlyCheckIn } from "@/lib/early-check-in";
import { useDeepClean } from "@/components/jobs/job-deep-clean";
import { formatTime } from "@/lib/cleaner";

export function JobDetailPopover({
  jobId,
  open,
  onOpenChange,
}: {
  jobId: number | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { toast } = useToast();
  const [, navigate] = useLocation();
  const earlyFor = useEarlyCheckIn();

  const { data: job } = useQuery<Job>({
    queryKey: ["/api/jobs", jobId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/jobs/${jobId}`);
      return res.json();
    },
    enabled: open && !!jobId,
  });
  const { data: property } = useQuery<Property>({
    queryKey: ["/api/properties", job?.propertyId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/properties/${job!.propertyId}`);
      return res.json();
    },
    enabled: !!job,
  });
  const { data: checklist = [] } = useQuery<ServiceChecklist[]>({ queryKey: ["/api/jobs", jobId, "checklist"], enabled: open && !!jobId });
  const result = grade(checklist);
  const cleaning = checklist.filter((c) => !c.inspectionOnly), failedChecks = checklist.filter((c) => c.inspectionOnly && c.inspectionPassed === 0);
  const done = cleaning.filter((c) => c.isCompleted).length;
  const { crewName } = useJobCrew();
  const deepClean = useDeepClean(open ? job?.propertyId : undefined);
  const { data: activity } = useQuery<{ priority: string[] }>({ queryKey: [`/api/jobs/${jobId}/cleaner-activity`], enabled: open && !!jobId, staleTime: 30_000 });
  const deepPriority = deepClean.tasks.filter((t) => activity?.priority.includes(t.key));
  const deepDue = deepClean.due;

  const statusMutation = useMutation({
    mutationFn: async (status: Job["status"]) => {
      const res = await apiRequest("PATCH", `/api/jobs/${jobId}`, {
        status,
        completedAt: status === "completed" ? new Date().toISOString() : job?.completedAt ?? null,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Job status updated" });
    },
    onError: (err: Error) => toast({ title: "Failed to update job", description: err.message, variant: "destructive" }),
  });

  if (!job) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="dialog-job-detail-popover">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {property?.name ?? `Property #${job.propertyId}`}
            <StatusBadge status={job.status} />
          </DialogTitle>
        </DialogHeader>

        <div className="space-y-2 text-sm">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Clock className="h-3.5 w-3.5" />
            {formatDate(job.scheduledDate)} at {job.scheduledTime} &middot; {job.durationMinutes} min
          </div>
          <div className="flex items-center gap-2 text-muted-foreground">
            <User className="h-3.5 w-3.5" />
            {job ? crewName(job) : "Unassigned"}
          </div>
          {property && (
            <div className="flex items-center gap-2 text-muted-foreground">
              <Home className="h-3.5 w-3.5" />
              {property.addressLine1}, {property.city}
            </div>
          )}
          <p className="capitalize text-muted-foreground">Type: {job.jobType.replace("_", " ")}</p>
          <p className="tabular-nums font-medium">{formatMoney(job.price)}</p>
          {earlyFor(job) && (
            <p className={`rounded-md p-2 text-xs font-medium ${earlyFor(job)!.overlaps ? "bg-status-overdue-bg text-status-overdue" : "bg-status-partial-bg text-status-partial"}`} data-testid="text-popover-early-checkin">
              Guests arrive early: {formatTime(earlyFor(job)!.time)}
              {earlyFor(job)!.overlaps ? `. This clean (${formatTime(job.scheduledTime)}, ${job.durationMinutes} min) runs past it. Start earlier or shorten it.` : ""}
            </p>
          )}
          {timingLine(job) && <p className="tabular-nums" data-testid="text-popover-timing">{timingLine(job)}</p>}
          {cleaning.length > 0 && (
            <div className="space-y-1 rounded-md border p-2" data-testid="popover-checklist">
              <p className="flex items-center gap-1.5 text-xs font-medium"><ListChecks className="h-3.5 w-3.5" />Checklist {done}/{cleaning.length}{result ? ` · inspection ${result.percent}%` : ""}</p>
              <ul className="max-h-48 space-y-0.5 overflow-y-auto text-xs">
                {cleaning.map((c) => (
                  <li key={c.id} className="flex items-baseline gap-1.5">
                    <Check className={`h-3 w-3 shrink-0 ${c.isCompleted ? "text-status-completed" : "invisible"}`} />
                    <span className={`flex-1 ${c.isCompleted ? "line-through text-muted-foreground" : ""}`}>{c.label}</span>
                    {c.completedAt && <span className="shrink-0 text-muted-foreground">{tickedLine(c)}</span>}
                    {c.inspectionPassed === 0 && <span className="shrink-0 font-medium text-status-overdue">Failed</span>}
                  </li>
                ))}
              </ul>
              {failedChecks.length > 0 && <p className="text-xs font-medium text-status-overdue">Inspection failed: {failedChecks.map((c) => c.label).join("; ")}</p>}
            </div>
          )}
          {(deepDue.length > 0 || deepPriority.length > 0) && <p className="text-xs" data-testid="text-popover-deep-clean">
            <span className="font-medium">Deep cleaning: {[deepPriority.length && `${deepPriority.length} priority`, deepDue.length && `${deepDue.length} due`].filter(Boolean).join(", ")}</span>
            {" · "}{(deepPriority.length ? deepPriority : deepDue).slice(0, 3).map((t) => t.label).join("; ")}{(deepPriority.length || deepDue.length) > 3 ? "…" : ""}
          </p>}
          {job.internalNotes && (
            <p className="rounded-md bg-muted p-2 text-xs" data-testid="text-popover-internal-notes">
              <span className="font-medium">Internal: </span>{job.internalNotes}
            </p>
          )}
        </div>

        <DialogFooter className="flex-col sm:flex-row gap-2 sm:justify-between">
          <div className="flex gap-2">
            {job.status === "scheduled" && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => statusMutation.mutate("in_progress")}
                disabled={statusMutation.isPending}
                data-testid="button-quick-start-job"
              >
                <Play className="h-3.5 w-3.5" /> Start
              </Button>
            )}
            {job.status === "in_progress" && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => statusMutation.mutate("completed")}
                disabled={statusMutation.isPending}
                data-testid="button-quick-complete-job"
              >
                <CheckCircle2 className="h-3.5 w-3.5" /> Complete
              </Button>
            )}
            {(job.status === "scheduled" || job.status === "in_progress") && (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5 text-status-overdue"
                onClick={() => statusMutation.mutate("canceled")}
                disabled={statusMutation.isPending}
                data-testid="button-quick-cancel-job"
              >
                <Ban className="h-3.5 w-3.5" /> Cancel
              </Button>
            )}
            {job.status === "completed" && (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => navigate(`/invoices/new?jobId=${job.id}`)} data-testid="button-popover-generate-invoice">
                <Receipt className="h-3.5 w-3.5" /> Generate Invoice
              </Button>
            )}
            {job.status === "canceled" && <DeleteJobButton jobId={job.id} onDeleted={() => onOpenChange(false)} />}
          </div>
          <Link href={`/jobs/${job.id}`}>
            <Button size="sm" className="gap-1.5" data-testid="link-open-job-detail">
              Open Job <ExternalLink className="h-3.5 w-3.5" />
            </Button>
          </Link>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
