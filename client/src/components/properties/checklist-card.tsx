import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ListChecks, Plus, X } from "lucide-react";
import type { JobTemplate } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FoldBody, FoldToggle, useFolded } from "@/components/fold";

type Item = { label: string; required: boolean };

/**
 * The property's cleaning checklist, built by the office. Every new job at this house copies it
 * (stays' turnover jobs too). Required items must be ticked before the cleaner can finish.
 */
export function ChecklistCard({ propertyId }: { propertyId: number }) {
  const { toast } = useToast();
  const folded = useFolded();
  const key = [`/api/properties/${propertyId}/checklist`];
  const { data: saved, isLoading } = useQuery<(Item & { id: number })[]>({ queryKey: key });
  const { data: templates = [] } = useQuery<JobTemplate[]>({ queryKey: ["/api/job-templates"] });
  const [items, setItems] = useState<Item[]>([]);
  const [draft, setDraft] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => { if (saved) setItems(saved.map(({ label, required }) => ({ label, required }))); }, [saved]);
  const dirty = !!saved && JSON.stringify(items) !== JSON.stringify(saved.map(({ label, required }) => ({ label, required })));

  const fail = (title: string) => (e: Error) => toast({ title, description: e.message, variant: "destructive" });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", key[0], { items: items.filter(i => i.label.trim()) })).json(),
    onSuccess: (list) => { queryClient.setQueryData(key, list); setJustSaved(true); toast({ title: "Checklist saved", description: "New jobs at this property will use it." }); },
    onError: fail("Couldn't save the checklist"),
  });
  const apply = useMutation({
    mutationFn: async () => (await apiRequest("POST", `${key[0]}/apply`)).json() as Promise<{ updated: number }>,
    onSuccess: ({ updated }) => {
      setJustSaved(false);
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: updated ? `Updated ${updated} upcoming job${updated === 1 ? "" : "s"}` : "No upcoming jobs to update", description: updated ? "Jobs a cleaner has started keep their list." : undefined });
    },
    onError: fail("Couldn't update upcoming jobs"),
  });

  const set = (i: number, change: Partial<Item>) => setItems(list => list.map((it, n) => (n === i ? { ...it, ...change } : it)));
  const move = (i: number, by: number) => setItems(list => { const n = [...list]; const [it] = n.splice(i, 1); n.splice(i + by, 0, it); return n; });
  const add = () => { if (!draft.trim()) return; setItems(list => [...list, { label: draft.trim(), required: false }]); setDraft(""); };
  const addTemplate = (id: string) => {
    const t = templates.find(t => String(t.id) === id);
    if (!t) return;
    let labels: string[] = [];
    try { labels = JSON.parse(t.defaultChecklist); } catch { /* bad template */ }
    setItems(list => [...list, ...labels.filter(l => !list.some(it => it.label === l)).map(label => ({ label, required: false }))]);
  };
  const requiredCount = items.filter(i => i.required).length;

  return <Card data-testid="card-property-checklist">
    <CardHeader className="pb-3">
      <CardTitle className="text-base flex items-center gap-2"><FoldToggle /><ListChecks className="h-4 w-4 text-muted-foreground" />Cleaning checklist
        {folded && saved && <span className="text-sm font-normal text-muted-foreground">· {saved.length ? `${saved.length} items${saved.some(i => i.required) ? `, ${saved.filter(i => i.required).length} required` : ""}` : "not set up"}</span>}</CardTitle>
      {!folded && <p className="text-sm text-muted-foreground">What cleaners tick off at this house. Every new job here copies it. Required items must be ticked before they can mark the job complete.</p>}
    </CardHeader>
    <FoldBody><CardContent className="space-y-3 text-sm">
      {isLoading ? <Skeleton className="h-24 w-full" /> : <>
        {!items.length && <p className="text-muted-foreground">No checklist yet, so jobs here use the Standard Turnover template's list. Start from a template below or add your own items.</p>}
        <ul className="space-y-1.5">
          {items.map((it, i) => <li key={i} className="flex items-center gap-2" data-testid={`row-property-checklist-${i}`}>
            <span className="w-5 text-right text-xs tabular-nums text-muted-foreground">{i + 1}</span>
            <Input value={it.label} maxLength={300} onChange={e => set(i, { label: e.target.value })} className="h-9 flex-1" aria-label={`Checklist item ${i + 1}`} />
            <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"><Switch checked={it.required} onCheckedChange={v => set(i, { required: v })} aria-label={`Item ${i + 1} required`} />Required</label>
            <Button size="icon" variant="ghost" className="h-8 w-8" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move item ${i + 1} up`}><ArrowUp className="h-3.5 w-3.5" /></Button>
            <Button size="icon" variant="ghost" className="h-8 w-8" disabled={i === items.length - 1} onClick={() => move(i, 1)} aria-label={`Move item ${i + 1} down`}><ArrowDown className="h-3.5 w-3.5" /></Button>
            <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => setItems(list => list.filter((_, n) => n !== i))} aria-label={`Remove item ${i + 1}`}><X className="h-3.5 w-3.5" /></Button>
          </li>)}
        </ul>
        <div className="flex gap-2">
          <Input placeholder="Add an item, e.g. Check under beds for left items" value={draft} maxLength={300} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }} className="h-9" data-testid="input-property-checklist-new" />
          <Button size="icon" variant="outline" className="h-9 w-9 shrink-0" disabled={!draft.trim()} onClick={add} aria-label="Add item"><Plus className="h-4 w-4" /></Button>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <Select value="" onValueChange={addTemplate}>
            <SelectTrigger className="h-9 w-56" aria-label="Add items from a template"><SelectValue placeholder="Add items from a template…" /></SelectTrigger>
            <SelectContent>{templates.map(t => <SelectItem key={t.id} value={String(t.id)}>{t.name}</SelectItem>)}</SelectContent>
          </Select>
          <div className="flex flex-wrap items-center gap-2">
            {items.length > 0 && <span className="text-xs text-muted-foreground">{items.length} items{requiredCount ? `, ${requiredCount} required` : ""}</span>}
            {dirty && <Button variant="ghost" size="sm" onClick={() => saved && setItems(saved.map(({ label, required }) => ({ label, required })))}>Undo changes</Button>}
            <Button size="sm" disabled={!dirty || save.isPending || items.some(i => !i.label.trim())} onClick={() => save.mutate()} data-testid="button-save-property-checklist">{save.isPending ? "Saving…" : "Save checklist"}</Button>
          </div>
        </div>
        {(justSaved || (!dirty && !!saved?.length)) && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 p-2.5">
          <p className="text-xs text-muted-foreground">Jobs already scheduled keep the list they were made with. Copy this list onto upcoming jobs here that no cleaner has started?</p>
          <Button size="sm" variant="outline" disabled={apply.isPending || dirty} onClick={() => apply.mutate()} data-testid="button-apply-property-checklist">Update upcoming jobs</Button>
        </div>}
      </>}
    </CardContent></FoldBody>
  </Card>;
}
