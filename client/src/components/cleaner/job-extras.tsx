import { useState } from "react";
import { ChevronDown, Package, Sparkles, Waves } from "lucide-react";
import { daysBetween, upkeepState } from "@shared/upkeep";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { type CleanerJob, SUPPLY_LEVELS } from "@/lib/cleaner";

// Extra sections of a cleaner's job page. Each takes the job and a `send` that posts a change
// and stores the updated job, resolving true when it saved, so the page keeps one source of truth.
export type Send = (path: string, body: unknown, message?: string) => Promise<boolean>;

function Section({ icon, title, children, testId }: { icon: React.ReactNode; title: string; children: React.ReactNode; testId?: string }) {
  return <Card data-testid={testId}><CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base">{icon}{title}</CardTitle></CardHeader>
    <CardContent className="space-y-2 text-sm">{children}</CardContent></Card>;
}
const ago = (last: string | undefined, today: string) => {
  if (!last) return "Never logged";
  const d = daysBetween(last, today);
  return `Last done ${d <= 0 ? "today" : d === 1 ? "yesterday" : `${d} days ago`}`;
};

/**
 * Deep-cleaning tasks and the hot tub drain, ticked on this job. Every task shows: the office's
 * priorities first, then what's due, then the rest as optional extras.
 */
export function DeepCleanSection({ job, today, send, busy }: { job: CleanerJob; today: string; send: Send; busy: boolean }) {
  const u = job.upkeep;
  const deep = u.tasks.filter(t => t.kind === "deep"), drain = u.tasks.find(t => t.kind === "hot_tub");
  const dueDays = (key: string) => u.tasks.find(t => t.key === key)?.dueDays;
  const isDue = (key: string) => ["due", "never"].includes(upkeepState(u.lastDone[key], today, dueDays(key)));
  const prio = (key: string) => u.priority.includes(key);
  const rank = (key: string) => (prio(key) ? 0 : isDue(key) ? 1 : 2);
  const tasks = [...deep].sort((a, b) => rank(a.key) - rank(b.key));
  const ticked = deep.filter(t => u.thisJob[t.key]).length;
  const due = deep.filter(t => isDue(t.key) && !u.thisJob[t.key]).length;
  const priorities = deep.filter(t => prio(t.key) && !u.thisJob[t.key]).length;
  const [open, setOpen] = useState(job.jobType === "deep_clean" || ticked > 0 || due > 0 || priorities > 0);
  const row = (key: string, label: string) => {
    const on = !!u.thisJob[key], locked = on && !u.thisJob[key].mine;
    return <label key={key} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-1" data-testid={`cleaner-upkeep-${key}`}>
      <Checkbox checked={on} disabled={!job.canEdit || busy || locked} onCheckedChange={v => { void send(`/api/cleaner/jobs/${job.id}/upkeep`, { task: key, done: v === true }); }} />
      <span className="min-w-0 flex-1"><span className={on ? "text-muted-foreground line-through" : ""}>{label}</span>
        <span className="block text-xs text-muted-foreground">{on ? (locked ? "Logged by the office" : "Done on this job") : ago(u.lastDone[key], today)}</span></span>
      {!on && (prio(key) ? <span className="rounded bg-primary/15 px-1.5 py-0.5 text-xs font-medium text-primary" data-testid={`tag-priority-${key}`}>Priority</span>
        : isDue(key) ? <span className="rounded bg-status-overdue-bg px-1.5 py-0.5 text-xs font-medium text-status-overdue">Due</span>
        : u.tasks.find(t => t.key === key)?.kind === "deep" && <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">Optional</span>)}
    </label>;
  };
  return <>
    {u.hasHotTub && drain && <Section icon={<Waves className="h-4 w-4 text-primary" />} title="Hot tub" testId="cleaner-hot-tub">
      <p className="text-muted-foreground">Tick this only when you did a full drain & refill. Regular chemicals and filter don't count.</p>
      {row(drain.key, drain.label)}
    </Section>}
    {/* Open when something is due, ticked, or it is a deep-clean job; otherwise one line. */}
    <Card data-testid="cleaner-deep-clean">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="flex w-full items-center gap-2 p-4 text-left" data-testid="button-toggle-deep-clean">
        <Sparkles className="h-4 w-4 shrink-0 text-primary" />
        <span className="flex-1 text-base font-semibold">Deep cleaning</span>
        <span className="text-xs text-muted-foreground">
          {[priorities && `${priorities} priority`, due && `${due} due`, ticked && `${ticked} done`].filter(Boolean).join(" · ") || "Nothing due"}
        </span>
        <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && <CardContent className="space-y-2 pt-0 text-sm">
        <p className="text-muted-foreground">{priorities ? "Do the Priority tasks first. " : ""}Optional tasks are extra if you have time.</p>
        {tasks.map(t => row(t.key, t.label))}
      </CardContent>}
    </Card>
  </>;
}

/**
 * Supplies at this house: count what's kept here with − / +, flag something as running low, and
 * write the office a note ("out of dish soap", "need more trash bags"). The note shows on the
 * office's job page and Supplies page.
 */
export function HouseSuppliesSection({ job, send, busy }: { job: CleanerJob; send: Send; busy: boolean }) {
  if (!job.supplies.length) return null;
  return <Section icon={<Package className="h-4 w-4 text-primary" />} title="Supplies at this house" testId="cleaner-supplies">
    <p className="text-muted-foreground">Mark how much is left. Low and Very low show up for the office to restock.</p>
    <ul className="divide-y">
      {job.supplies.map(s => <li key={s.id} className="space-y-1.5 py-2" data-testid={`cleaner-supply-${s.id}`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 font-medium">{s.name}</span>
          <div className="flex gap-1" role="group" aria-label={`How much ${s.name} is left`}>
            {SUPPLY_LEVELS.map(l => <Button key={l.value} size="sm" className="h-9" aria-pressed={s.level === l.value} disabled={busy}
              variant={s.level === l.value ? (l.value === "stocked" ? "default" : "destructive") : "outline"}
              onClick={() => { if (s.level !== l.value) void send(`/api/cleaner/jobs/${job.id}/supplies/${s.id}/level`, { level: l.value }); }}>{l.label}</Button>)}
          </div>
        </div>
        {s.notes && <p className="text-xs text-muted-foreground">{s.notes}</p>}
      </li>)}
    </ul>
  </Section>;
}

