import { ArrowDown, ArrowUp, Plus, X } from "lucide-react";
import { everyText } from "@shared/upkeep";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/** One editable deep-cleaning task. `key` is missing for a task that hasn't been saved yet. */
export type EditableTask = { key?: string; label: string; area: string; dueDays: number };

/**
 * Rows of tasks the office can rename, regroup (area), reschedule (every N days), reorder and
 * remove, plus an "Add a task" button. Used for the main list (Settings) and one house's extras.
 */
export function TaskListEditor({ tasks, onChange, addLabel = "Add a task", testId = "task-editor" }: {
  tasks: EditableTask[]; onChange: (tasks: EditableTask[]) => void; addLabel?: string; testId?: string;
}) {
  const set = (i: number, change: Partial<EditableTask>) => onChange(tasks.map((t, n) => (n === i ? { ...t, ...change } : t)));
  const move = (i: number, by: number) => { const n = [...tasks]; const [t] = n.splice(i, 1); n.splice(i + by, 0, t); onChange(n); };
  const areas = Array.from(new Set(tasks.map(t => t.area).filter(Boolean)));
  return (
    <div className="space-y-2" data-testid={testId}>
      {tasks.map((t, i) => (
        <div key={t.key ?? `new-${i}`} className="rounded-md border p-2 space-y-2 sm:space-y-0 sm:flex sm:items-center sm:gap-2" data-testid={`${testId}-row-${i}`}>
          <Input value={t.label} maxLength={200} onChange={e => set(i, { label: e.target.value })} placeholder="What to do, e.g. Vacuum floor vents" className="h-9 sm:flex-1" aria-label={`Task ${i + 1} name`} />
          <div className="flex items-center gap-2">
            <Input value={t.area} maxLength={60} list={`${testId}-areas`} onChange={e => set(i, { area: e.target.value })} placeholder="Area" className="h-9 w-28" aria-label={`Task ${i + 1} area`} />
            <label className="flex items-center gap-1 text-xs text-muted-foreground whitespace-nowrap" title={everyText(t.dueDays)}>
              every
              <Input type="number" inputMode="numeric" min={1} max={730} value={Number.isFinite(t.dueDays) ? t.dueDays : ""} onChange={e => set(i, { dueDays: e.target.valueAsNumber })}
                className="h-9 w-16 px-2" aria-label={`Task ${i + 1} due every how many days`} />
              days
            </label>
            <div className="ml-auto flex">
              <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move task ${i + 1} up`}><ArrowUp className="h-3.5 w-3.5" /></Button>
              <Button type="button" size="icon" variant="ghost" className="h-8 w-8" disabled={i === tasks.length - 1} onClick={() => move(i, 1)} aria-label={`Move task ${i + 1} down`}><ArrowDown className="h-3.5 w-3.5" /></Button>
              <Button type="button" size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => onChange(tasks.filter((_, n) => n !== i))} aria-label={`Remove task ${i + 1}`}><X className="h-3.5 w-3.5" /></Button>
            </div>
          </div>
        </div>
      ))}
      <datalist id={`${testId}-areas`}>{areas.map(a => <option key={a} value={a} />)}</datalist>
      <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={() => onChange([...tasks, { label: "", area: tasks[tasks.length - 1]?.area ?? "", dueDays: 30 }])} data-testid={`${testId}-add`}>
        <Plus className="h-3.5 w-3.5" />{addLabel}
      </Button>
    </div>
  );
}

/** Problems that stop a list from saving, in plain words. */
export function taskListProblem(tasks: EditableTask[]) {
  if (tasks.some(t => !t.label.trim())) return "Every task needs a name.";
  if (tasks.some(t => !Number.isInteger(t.dueDays) || t.dueDays < 1 || t.dueDays > 730)) return "Due every 1 to 730 days.";
  return null;
}
