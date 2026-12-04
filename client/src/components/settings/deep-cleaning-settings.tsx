import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Waves } from "lucide-react";
import { everyText, type UpkeepTask } from "@shared/upkeep";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { TaskListEditor, taskListProblem, type EditableTask } from "@/components/upkeep-task-editor";

type MainList = { tasks: UpkeepTask[]; hotTubDueDays: number };
const strip = (tasks: UpkeepTask[]): EditableTask[] => tasks.map(({ key, label, area, dueDays }) => ({ key, label, area, dueDays }));

/**
 * The main deep-cleaning list every house starts from: names, areas, how often each is due,
 * and order. Each house can still switch tasks off or add its own (on the property page).
 */
export function DeepCleaningSettings() {
  const { toast } = useToast();
  const { data, isLoading } = useQuery<MainList>({ queryKey: ["/api/upkeep-tasks"], staleTime: 0 });
  const [tasks, setTasks] = useState<EditableTask[]>([]);
  const [hotTub, setHotTub] = useState(30);
  useEffect(() => { if (data) { setTasks(strip(data.tasks)); setHotTub(data.hotTubDueDays); } }, [data]);
  const dirty = !!data && (JSON.stringify(tasks) !== JSON.stringify(strip(data.tasks)) || hotTub !== data.hotTubDueDays);
  const problem = taskListProblem(tasks) ?? (!Number.isInteger(hotTub) || hotTub < 1 || hotTub > 730 ? "The hot tub drain is due every 1 to 730 days." : null);
  const removed = data ? data.tasks.filter(t => !tasks.some(x => x.key === t.key)).length : 0;
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", "/api/upkeep-tasks", { tasks: tasks.map(t => ({ ...t, label: t.label.trim(), area: t.area.trim() })), hotTubDueDays: hotTub })).json(),
    onSuccess: (saved: MainList) => {
      queryClient.setQueryData(["/api/upkeep-tasks"], saved);
      queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).includes("upkeep") });
      toast({ title: "Deep-cleaning list saved", description: "Every house uses it now, with its own adjustments." });
    },
    onError: (e: Error) => toast({ title: "Couldn't save", description: e.message, variant: "destructive" }),
  });

  return (
    <Card data-testid="card-deep-cleaning-settings">
      <CardHeader>
        <CardTitle className="text-base">Deep-cleaning tasks</CardTitle>
        <p className="text-sm text-muted-foreground">
          The main list every house uses. Set how often each task is due; cleaners see what's due on their jobs.
          To switch a task off at one house, or add one only a house needs, open that property and use "Customize for this house".
        </p>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {isLoading || !data ? <Skeleton className="h-64 w-full" /> : <>
          <TaskListEditor tasks={tasks} onChange={setTasks} testId="main-tasks" />
          <div className="flex flex-wrap items-center gap-3 rounded-md border p-3">
            <Waves className="h-4 w-4 text-muted-foreground" />
            <span className="font-medium">Hot tub full drain & refill</span>
            <label className="flex items-center gap-1 text-xs text-muted-foreground">every
              <Input type="number" min={1} max={730} value={Number.isFinite(hotTub) ? hotTub : ""} onChange={e => setHotTub(e.target.valueAsNumber)} className="h-9 w-16 px-2" aria-label="Hot tub drain due every how many days" />
              days</label>
            <span className="text-xs text-muted-foreground">({everyText(Number.isFinite(hotTub) && hotTub > 0 ? hotTub : 30).toLowerCase()}, at houses with a hot tub)</span>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
            {removed > 0 && <p className="mr-auto text-xs text-muted-foreground">{removed} task{removed === 1 ? "" : "s"} will come off the list. Past logs keep their names.</p>}
            {problem && <p className="mr-auto text-xs text-destructive">{problem}</p>}
            {dirty && <Button variant="ghost" size="sm" onClick={() => { setTasks(strip(data.tasks)); setHotTub(data.hotTubDueDays); }}>Undo changes</Button>}
            <Button size="sm" disabled={!dirty || !!problem || save.isPending} onClick={() => save.mutate()} data-testid="button-save-main-tasks">{save.isPending ? "Saving…" : "Save list"}</Button>
          </div>
        </>}
      </CardContent>
    </Card>
  );
}
