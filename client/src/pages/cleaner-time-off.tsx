import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlertTriangle, ArrowLeft, CalendarOff, Trash2 } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { businessDate } from "@/lib/format";
import { type CleanerTimeOff, formatDay } from "@/lib/cleaner";

const range = (t: { startDate: string; endDate: string }) => (t.startDate === t.endDate ? formatDay(t.startDate) : `${formatDay(t.startDate)} – ${formatDay(t.endDate)}`);

/** Days the cleaner can't work. The office sees these when assigning jobs. */
export default function CleanerTimeOffPage() {
  const { toast } = useToast();
  const today = businessDate();
  const [startDate, setStart] = useState(today);
  const [endDate, setEnd] = useState(today);
  const [note, setNote] = useState("");
  const { data: list = [], isLoading } = useQuery<CleanerTimeOff[]>({ queryKey: ["/api/cleaner/time-off"] });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["/api/cleaner/time-off"] });

  const add = useMutation({
    mutationFn: async () => (await apiRequest("POST", "/api/cleaner/time-off", { startDate, endDate, note })).json() as Promise<CleanerTimeOff>,
    onSuccess: (t) => {
      refresh(); setNote("");
      toast(t.jobs.length
        ? { title: "Time off saved", description: `You have ${t.jobs.length} job${t.jobs.length === 1 ? "" : "s"} on those days. Call the office so they can reassign ${t.jobs.length === 1 ? "it" : "them"}.` }
        : { title: "Time off saved", description: "The office will see it when they assign jobs." });
    },
    onError: (e: Error) => toast({ title: "Couldn't save", description: e.message, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async (id: number) => apiRequest("DELETE", `/api/cleaner/time-off/${id}`),
    onSuccess: () => { refresh(); toast({ title: "Time off removed" }); },
    onError: (e: Error) => toast({ title: "Couldn't remove", description: e.message, variant: "destructive" }),
  });

  return <div className="mx-auto max-w-2xl space-y-5 p-4">
    <Link href="/"><Button variant="ghost" size="sm" className="-ml-2 gap-1"><ArrowLeft className="h-4 w-4" /> My jobs</Button></Link>
    <div>
      <h1 className="text-2xl font-semibold">Time off</h1>
      <p className="text-sm text-muted-foreground">Days you can't work. The office sees these when they assign jobs.</p>
    </div>

    <Card>
      <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base"><CalendarOff className="h-4 w-4 text-primary" />Add days off</CardTitle></CardHeader>
      <CardContent>
        <form className="space-y-3" onSubmit={e => { e.preventDefault(); add.mutate(); }} data-testid="form-time-off">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1"><Label htmlFor="off-start">First day</Label>
              <Input id="off-start" type="date" min={today} value={startDate} required className="h-11"
                onChange={e => { setStart(e.target.value); if (endDate < e.target.value) setEnd(e.target.value); }} data-testid="input-time-off-start" /></div>
            <div className="space-y-1"><Label htmlFor="off-end">Last day</Label>
              <Input id="off-end" type="date" min={startDate || today} value={endDate} required className="h-11" onChange={e => setEnd(e.target.value)} data-testid="input-time-off-end" /></div>
          </div>
          <div className="space-y-1"><Label htmlFor="off-note">Note for the office <span className="font-normal text-muted-foreground">(optional)</span></Label>
            <Input id="off-note" value={note} maxLength={300} onChange={e => setNote(e.target.value)} placeholder="e.g. Away, or available after 2 PM" className="h-11" data-testid="input-time-off-note" /></div>
          <Button type="submit" className="h-11 w-full" disabled={add.isPending || !startDate || !endDate} data-testid="button-add-time-off">{add.isPending ? "Saving…" : "Save time off"}</Button>
        </form>
      </CardContent>
    </Card>

    <section className="space-y-2">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">Coming up{list.length > 0 && ` · ${list.length}`}</h2>
      {isLoading ? <Skeleton className="h-16 w-full" /> : list.length ? list.map(t => <Card key={t.id} data-testid={`card-time-off-${t.id}`}>
        <CardContent className="flex items-start gap-3 p-4">
          <div className="min-w-0 flex-1 space-y-1">
            <p className="font-semibold">{range(t)}</p>
            {t.note && <p className="text-sm text-muted-foreground">{t.note}</p>}
            {t.jobs.length > 0 && <div className="rounded-md border border-status-partial/40 bg-status-partial-bg px-2 py-1.5 text-xs text-status-partial">
              <p className="flex items-center gap-1 font-semibold"><AlertTriangle className="h-3.5 w-3.5" />You're still on {t.jobs.length} job{t.jobs.length === 1 ? "" : "s"} these days. Call the office.</p>
              {t.jobs.slice(0, 4).map(j => <Link key={j.id} href={`/job/${j.id}`} className="block underline-offset-2 hover:underline">{formatDay(j.scheduledDate)} · {j.propertyName}</Link>)}
            </div>}
          </div>
          <Button variant="ghost" size="icon" className="h-9 w-9 shrink-0" aria-label={`Remove time off ${range(t)}`} disabled={remove.isPending} onClick={() => remove.mutate(t.id)} data-testid={`button-remove-time-off-${t.id}`}><Trash2 className="h-4 w-4" /></Button>
        </CardContent>
      </Card>) : <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">No time off coming up.</p>}
    </section>
  </div>;
}
