import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { everyText, type UpkeepTask } from "@shared/upkeep";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { TaskListEditor, taskListProblem, type EditableTask } from "@/components/upkeep-task-editor";

type Settings = { main: (UpkeepTask & { enabled: boolean })[]; extras: UpkeepTask[] };

/** One house's deep-cleaning adjustments: switch main-list tasks off here, and add tasks only this house has. */
export function HouseTasksDialog({ propertyId, onClose }: { propertyId: number; onClose: () => void }) {
  const { toast } = useToast();
  const url = `/api/properties/${propertyId}/upkeep-settings`;
  const { data, isLoading } = useQuery<Settings>({ queryKey: [url], staleTime: 0 });
  const [off, setOff] = useState<Set<string>>(new Set());
  const [extras, setExtras] = useState<EditableTask[]>([]);
  useEffect(() => {
    if (!data) return;
    setOff(new Set(data.main.filter(t => !t.enabled).map(t => t.key)));
    setExtras(data.extras.map(({ key, label, area, dueDays }) => ({ key, label, area, dueDays })));
  }, [data]);
  const problem = taskListProblem(extras);
  const save = useMutation({
    mutationFn: async () => apiRequest("PUT", url, { off: Array.from(off), extras: extras.map(t => ({ ...t, label: t.label.trim(), area: t.area.trim() })) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).includes("upkeep") });
      toast({ title: "Tasks for this house saved" });
      onClose();
    },
    onError: (e: Error) => toast({ title: "Couldn't save", description: e.message, variant: "destructive" }),
  });
  const toggle = (key: string, on: boolean) => setOff(s => { const n = new Set(s); on ? n.delete(key) : n.add(key); return n; });
  const onCount = data ? data.main.length - off.size : 0;

  return (
    <Dialog open onOpenChange={o => !o && onClose()}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] max-w-2xl overflow-y-auto" data-testid="dialog-house-tasks">
        <DialogHeader>
          <DialogTitle>Deep-cleaning tasks for this house</DialogTitle>
          <DialogDescription>
            Switch off main-list tasks that don't apply here, and add tasks only this house needs. To change a task for every house, use the Deep Cleaning tab in <Link href="/settings" className="text-primary underline-offset-2 hover:underline" onClick={onClose}>Settings</Link>.
          </DialogDescription>
        </DialogHeader>
        {isLoading || !data ? <Skeleton className="h-48 w-full" /> : <div className="space-y-5 text-sm">
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold">Main list <span className="font-normal text-muted-foreground">· {onCount} of {data.main.length} on</span></h3>
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setOff(new Set())}>All on</Button>
                <Button size="sm" variant="ghost" onClick={() => setOff(new Set(data.main.map(t => t.key)))}>All off</Button>
              </div>
            </div>
            <ul className="divide-y rounded-md border">
              {data.main.map(t => <li key={t.key} className="flex items-center gap-3 px-3 py-2" data-testid={`row-house-main-${t.key}`}>
                <span className={`min-w-0 flex-1 ${off.has(t.key) ? "text-muted-foreground line-through" : ""}`}>{t.label}
                  <span className="block text-xs text-muted-foreground">{[t.area, everyText(t.dueDays)].filter(Boolean).join(" · ")}</span></span>
                <Switch checked={!off.has(t.key)} onCheckedChange={v => toggle(t.key, v)} aria-label={`${t.label} at this house`} />
              </li>)}
            </ul>
          </section>
          <section className="space-y-2">
            <h3 className="font-semibold">Only at this house</h3>
            {!extras.length && <p className="text-muted-foreground">None yet. Add tasks like "Clean the sauna" or "Wash the pool towels".</p>}
            <TaskListEditor tasks={extras} onChange={setExtras} addLabel="Add a task for this house" testId="house-extras" />
          </section>
          <p className="text-xs text-muted-foreground">Switching a task off or removing one keeps its history; it just stops showing as due here.</p>
        </div>}
        <DialogFooter className="gap-2">
          {problem && <p className="mr-auto self-center text-xs text-destructive">{problem}</p>}
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={() => save.mutate()} disabled={!data || !!problem || save.isPending} data-testid="button-save-house-tasks">{save.isPending ? "Saving…" : "Save"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
