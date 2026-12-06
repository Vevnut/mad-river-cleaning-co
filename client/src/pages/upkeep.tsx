import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { SlidersHorizontal, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HouseTasksDialog } from "@/components/properties/house-tasks-dialog";
import { upkeepState, type UpkeepTask } from "@shared/upkeep";
import { businessDate } from "@/lib/format";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { UpkeepBadge, lastDoneText } from "@/components/properties/upkeep-card";

type Row = { propertyId: number; name: string; hasHotTub: boolean; lastDone: Record<string, string>; tasks: UpkeepTask[] };

/** Every property's deep-cleaning and hot tub status, most overdue first. Click a row to log work. */
export default function UpkeepPage() {
  const [, navigate] = useLocation();
  const today = businessDate();
  const [customizing, setCustomizing] = useState<number | null>(null);
  const { data = [], isLoading } = useQuery<Row[]>({ queryKey: ["/api/upkeep"] });
  const rows = useMemo(() => data.map(p => {
    const deep = p.tasks.filter(t => t.kind === "deep"), drainTask = p.tasks.find(t => t.kind === "hot_tub");
    const due = deep.filter(t => ["due", "never"].includes(upkeepState(p.lastDone[t.key], today, t.dueDays))).length;
    const dates = deep.map(t => p.lastDone[t.key]).filter(Boolean).sort();
    const drain = p.lastDone["hot_tub_drain"];
    const drainState = p.hasHotTub && drainTask ? upkeepState(drain, today, drainTask.dueDays) : null;
    return { ...p, due, total: deep.length, latest: dates[dates.length - 1], drain, drainState };
  }).sort((a, b) => (b.due + (b.drainState === "due" || b.drainState === "never" ? 1 : 0)) - (a.due + (a.drainState === "due" || a.drainState === "never" ? 1 : 0)) || a.name.localeCompare(b.name)), [data, today]);

  return <div className="p-4 md:p-6 space-y-4">
    <div>
      <h1 className="text-xl font-semibold" data-testid="text-page-title">Deep Cleaning</h1>
      <p className="text-sm text-muted-foreground">Deep-cleaning tasks and hot tub drains at each property. Each task has its own schedule (Settings → Deep Cleaning). Open a property to log work or adjust its tasks.</p>
    </div>
    {isLoading ? <Skeleton className="h-40 w-full" /> : !rows.length ? <div className="rounded-md border border-dashed p-10 text-center space-y-2">
      <Sparkles className="h-6 w-6 mx-auto text-muted-foreground" /><p className="text-sm">No active properties yet.</p>
    </div> : <div className="rounded-md border overflow-x-auto"><Table className="min-w-[560px]">
      <TableHeader><TableRow><TableHead>Property</TableHead><TableHead>Deep cleaning</TableHead><TableHead>Last task done</TableHead><TableHead>Hot tub drain</TableHead><TableHead className="text-right">Tasks for this house</TableHead></TableRow></TableHeader>
      <TableBody>{rows.map(r => <TableRow key={r.propertyId} className="cursor-pointer" onClick={() => navigate(`/properties/${r.propertyId}`)} data-testid={`row-upkeep-property-${r.propertyId}`}>
        <TableCell className="font-medium">{r.name}</TableCell>
        <TableCell className="whitespace-nowrap">{r.due ? <span className="flex items-center gap-2"><UpkeepBadge state={r.latest ? "due" : "never"} />{r.due} of {r.total} tasks</span> : <span className="flex items-center gap-2"><UpkeepBadge state="ok" />All up to date</span>}</TableCell>
        <TableCell className="whitespace-nowrap text-muted-foreground">{r.latest ? lastDoneText(r.latest, today) : "Never logged"}</TableCell>
        <TableCell className="whitespace-nowrap">{r.drainState ? <span className="flex items-center gap-2"><UpkeepBadge state={r.drainState} /><span className="text-muted-foreground">{r.drain ? lastDoneText(r.drain, today) : ""}</span></span> : <span className="text-muted-foreground">No hot tub</span>}</TableCell>
        <TableCell className="text-right">
          {/* Its own click: the row itself opens the property. */}
          <Button size="sm" variant="outline" className="gap-1.5" onClick={e => { e.stopPropagation(); setCustomizing(r.propertyId); }} data-testid={`button-customize-tasks-${r.propertyId}`}>
            <SlidersHorizontal className="h-3.5 w-3.5" />Customize
          </Button>
        </TableCell>
      </TableRow>)}</TableBody>
    </Table></div>}
    {customizing != null && <HouseTasksDialog propertyId={customizing} onClose={() => setCustomizing(null)} />}
  </div>;
}
