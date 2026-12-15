import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { ClipboardCheck, Copy, Plus, X } from "lucide-react";
import type { ServiceChecklist } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { grade } from "@/components/jobs/job-progress";

/**
 * The job's inspection: Pass/Fail on its own inspection-only items (cleaners never see these)
 * plus the grade across everything inspected on the job, cleaning items included.
 */
export function InspectionCard({ jobId, items, all }: { jobId: number; items: ServiceChecklist[]; all: ServiceChecklist[] }) {
  const { toast } = useToast();
  const [label, setLabel] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["/api/jobs", jobId, "checklist"] });
  const onError = (e: Error) => toast({ title: "Couldn't save the inspection", description: e.message, variant: "destructive" });
  const add = useMutation({
    mutationFn: async (text: string) => (await apiRequest("POST", "/api/checklist-items", {
      jobId, label: text, isCompleted: false, inspectionOnly: true, section: "",
      sortOrder: Math.max(-1, ...all.map((c) => c.sortOrder)) + 1,
    })).json(),
    onSuccess: () => { refresh(); setLabel(""); },
    onError,
  });
  const copy = useMutation({
    mutationFn: async () => (await apiRequest("POST", `/api/inspections/${jobId}/copy-last`, {})).json() as Promise<{ added: number }>,
    onSuccess: (r) => { refresh(); toast({ title: r.added ? `Copied ${r.added} item${r.added === 1 ? "" : "s"} from the last inspection here` : "Already has those items" }); },
    onError,
  });
  const mark = useMutation({
    mutationFn: async ({ id, inspectionPassed }: { id: number; inspectionPassed: number | null }) => (await apiRequest("PATCH", `/api/checklist-items/${id}`, { inspectionPassed })).json(),
    onSuccess: refresh, onError,
  });
  const remove = useMutation({ mutationFn: async (id: number) => apiRequest("DELETE", `/api/checklist-items/${id}`), onSuccess: refresh, onError });
  const result = grade(all);

  return (
    <Card data-testid="card-inspection">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><ClipboardCheck className="h-4 w-4 text-muted-foreground" /> Inspection</CardTitle>
        <p className="text-xs text-muted-foreground">Extra things to check on this job. Cleaners don't see this list, only their grade. Pass/Fail on cleaning items counts too.</p>
        {result && <p className="text-sm font-medium" data-testid="text-inspection-grade">Grade: {result.percent}% passed ({result.passed} of {result.inspected})</p>}
      </CardHeader>
      <CardContent className="space-y-2">
        {items.length === 0
          ? <p className="text-sm text-muted-foreground" data-testid="empty-inspection">No inspection items on this job yet.</p>
          : <ul className="space-y-1.5">{items.map((item) => (
            <li key={item.id} className="flex items-center gap-2" data-testid={`inspection-item-${item.id}`}>
              <span className="flex-1 text-sm">{item.label}</span>
              {([[1, "Pass"], [0, "Fail"]] as const).map(([v, text]) => (
                <button key={v} type="button" aria-pressed={item.inspectionPassed === v} disabled={mark.isPending}
                  onClick={() => mark.mutate({ id: item.id, inspectionPassed: item.inspectionPassed === v ? null : v })}
                  className={`rounded px-1.5 py-0.5 text-xs ${item.inspectionPassed === v ? (v ? "bg-status-completed-bg font-medium text-status-completed" : "bg-status-overdue-bg font-medium text-status-overdue") : "text-muted-foreground/70 hover:text-foreground"}`}
                  data-testid={`button-inspection-${text.toLowerCase()}-${item.id}`}>{text}</button>
              ))}
              <button type="button" onClick={() => remove.mutate(item.id)} className="rounded p-1 text-muted-foreground/60 hover:text-destructive" aria-label={`Remove ${item.label}`}>
                <X className="h-3.5 w-3.5" />
              </button>
            </li>
          ))}</ul>}
        <form className="flex gap-2 pt-1" onSubmit={(e) => { e.preventDefault(); if (label.trim()) add.mutate(label.trim()); }}>
          <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={300} placeholder="Add inspection item, e.g. Hot tub cover locked" className="h-9 text-sm" aria-label="New inspection item" data-testid="input-new-inspection-item" />
          <Button type="submit" size="icon" variant="outline" className="h-9 w-9 shrink-0" disabled={!label.trim() || add.isPending} aria-label="Add inspection item"><Plus className="h-4 w-4" /></Button>
        </form>
        <Button type="button" variant="ghost" size="sm" className="gap-1.5" disabled={copy.isPending} onClick={() => copy.mutate()} data-testid="button-copy-last-inspection">
          <Copy className="h-3.5 w-3.5" /> Copy the list from the last inspection at this house
        </Button>
      </CardContent>
    </Card>
  );
}
