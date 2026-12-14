import { useMemo, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { MessageSquareText, Package, Pencil, Plus, Trash2 } from "lucide-react";
import type { Property } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { SUPPLY_LEVELS, type SupplyLevel } from "@/lib/cleaner";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Supply = { id: number; name: string; propertyId: number | null; propertyName: string | null; notes: string; level: SupplyLevel; low: boolean; updatedAt: string; updatedBy: string };
const OURS = "ours";
const refresh = () => queryClient.invalidateQueries({ queryKey: ["/api/supplies"] });

type SupplyNote = { jobId: number; date: string; notes: string; propertyName: string; cleaner: string };
const shortDay = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });

/** What cleaners wrote about supplies on their jobs in the last 60 days, newest first. */
function CleanerSupplyNotes() {
  const { data: notes = [] } = useQuery<SupplyNote[]>({ queryKey: ["/api/supply-notes"] });
  const [all, setAll] = useState(false);
  if (!notes.length) return null;
  const shown = all ? notes : notes.slice(0, 5);
  return <div className="rounded-lg border p-3 space-y-2" data-testid="card-supply-notes">
    <p className="flex items-center gap-2 text-sm font-semibold"><MessageSquareText className="h-4 w-4 text-primary" />Notes from cleaners</p>
    <ul className="divide-y text-sm">
      {shown.map(n => <li key={n.jobId} className="py-2">
        <p className="text-xs text-muted-foreground"><Link href={`/jobs/${n.jobId}`} className="font-medium text-foreground hover:underline">{n.propertyName}</Link> · {shortDay(n.date)} · {n.cleaner}</p>
        <p className="whitespace-pre-wrap">{n.notes}</p>
      </li>)}
    </ul>
    {notes.length > 5 && <Button variant="ghost" size="sm" className="h-8 px-2 text-xs" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${notes.length}`}</Button>}
  </div>;
}

export default function SuppliesPage() {
  const { toast } = useToast();
  const { data: items = [], isLoading } = useQuery<Supply[]>({ queryKey: ["/api/supplies"] });
  const { data: properties = [] } = useQuery<Property[]>({ queryKey: ["/api/properties"] });
  const [where, setWhere] = useState("all"), [lowOnly, setLowOnly] = useState(true), [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Supply | "new" | null>(null);
  const shown = useMemo(() => items.filter(s =>
    (where === "all" || (where === OURS ? s.propertyId == null : String(s.propertyId) === where)) && (!lowOnly || s.low)
    && (!search.trim() || s.name.toLowerCase().includes(search.trim().toLowerCase()))), [items, where, lowOnly, search]);
  const lowCount = items.filter(s => s.low).length;

  const setLevel = useMutation({
    mutationFn: async ({ id, level }: { id: number; level: SupplyLevel }) => (await apiRequest("POST", `/api/supplies/${id}/level`, { level })).json(),
    onSuccess: (s: Supply) => queryClient.setQueryData<Supply[]>(["/api/supplies"], list => list?.map(x => (x.id === s.id ? s : x))),
    onError: (e: Error) => toast({ title: "Couldn't change the level", description: e.message, variant: "destructive" }),
  });

  return <div className="p-4 md:p-6 space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold" data-testid="text-page-title">Supplies</h1>
        <p className="text-sm text-muted-foreground">Your own stock and what's kept at each property, marked Stocked, Low or Very low. Cleaners mark items at the houses they clean; anything Low or Very low shows here.</p>
      </div>
      <Button onClick={() => setEditing("new")} className="gap-1.5" data-testid="button-add-supply"><Plus className="h-4 w-4" />Add item</Button>
    </div>
    <CleanerSupplyNotes />
    <div className="flex flex-wrap items-center gap-3">
      <Input className="max-w-xs" placeholder="Search items" aria-label="Search supplies" value={search} onChange={e => setSearch(e.target.value)} />
      <Select value={where} onValueChange={setWhere}><SelectTrigger className="w-52" aria-label="Filter by location"><SelectValue /></SelectTrigger><SelectContent>
        <SelectItem value="all">All locations</SelectItem><SelectItem value={OURS}>Our stock</SelectItem>
        {properties.map(p => <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>)}
      </SelectContent></Select>
      <label className="flex items-center gap-2 text-sm"><Switch checked={lowOnly} onCheckedChange={setLowOnly} aria-label="Show only Low and Very low items" />Low or Very low only{lowCount ? ` (${lowCount})` : ""}</label>
    </div>

    {isLoading ? <Skeleton className="h-40 w-full" /> : !shown.length ? <div className="rounded-md border border-dashed p-10 text-center space-y-2">
      <Package className="h-6 w-6 mx-auto text-muted-foreground" />
      <p className="text-sm font-medium">{!items.length ? "No supplies yet." : lowOnly && !search.trim() && where === "all" ? "Everything is stocked." : "No items match."}</p>
      {!items.length && <p className="text-sm text-muted-foreground">Add what you keep on hand, like paper towels, trash bags or hot tub chemicals.</p>}
    </div> : <div className="rounded-md border overflow-x-auto"><Table className="min-w-[620px]">
      <TableHeader><TableRow><TableHead>Item</TableHead><TableHead>Location</TableHead><TableHead>Level</TableHead><TableHead>Last changed</TableHead><TableHead className="w-10" /></TableRow></TableHeader>
      <TableBody>{shown.map(s => <TableRow key={s.id} data-testid={`row-supply-${s.id}`}>
        <TableCell><span className="font-medium">{s.name}</span>{s.level === "very_low" && <Badge variant="outline" className="ml-2 bg-status-overdue-bg text-status-overdue border-transparent">Reorder</Badge>}{s.notes && <span className="block text-xs text-muted-foreground max-w-[260px] truncate">{s.notes}</span>}</TableCell>
        <TableCell className="whitespace-nowrap">{s.propertyName ?? "Our stock"}</TableCell>
        <TableCell><Select value={s.level} onValueChange={v => setLevel.mutate({ id: s.id, level: v as SupplyLevel })} disabled={setLevel.isPending}>
          <SelectTrigger className={`h-8 w-32 ${s.low ? "text-status-overdue" : ""}`} aria-label={`Level for ${s.name}`} data-testid={`select-supply-level-${s.id}`}><SelectValue /></SelectTrigger>
          <SelectContent>{SUPPLY_LEVELS.map(l => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}</SelectContent>
        </Select></TableCell>
        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{new Date(s.updatedAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}{s.updatedBy ? ` · ${s.updatedBy}` : ""}</TableCell>
        <TableCell><Button size="icon" variant="ghost" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)}><Pencil className="h-4 w-4" /></Button></TableCell>
      </TableRow>)}</TableBody>
    </Table></div>}
    {editing && <SupplyDialog item={editing === "new" ? null : editing} properties={properties} defaultWhere={where === "all" ? OURS : where} onClose={() => setEditing(null)} />}
  </div>;
}

function SupplyDialog({ item, properties, defaultWhere, onClose }: { item: Supply | null; properties: Property[]; defaultWhere: string; onClose: () => void }) {
  const { toast } = useToast();
  const [name, setName] = useState(item?.name ?? ""), [where, setWhere] = useState(item ? (item.propertyId == null ? OURS : String(item.propertyId)) : defaultWhere);
  const [level, setLevel] = useState<SupplyLevel>(item?.level ?? "stocked"), [notes, setNotes] = useState(item?.notes ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = useMutation({
    mutationFn: async () => {
      const body = { name, propertyId: where === OURS ? null : Number(where), level, notes };
      return apiRequest(item ? "PATCH" : "POST", item ? `/api/supplies/${item.id}` : "/api/supplies", body);
    },
    onSuccess: () => { refresh(); onClose(); },
    onError: (e: Error) => toast({ title: "Couldn't save", description: e.message, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async () => apiRequest("DELETE", `/api/supplies/${item!.id}`),
    onSuccess: () => { refresh(); onClose(); toast({ title: `${item!.name} removed` }); },
    onError: (e: Error) => toast({ title: "Couldn't remove", description: e.message, variant: "destructive" }),
  });
  return <Dialog open onOpenChange={o => !o && onClose()}><DialogContent className="max-w-md">
    <DialogHeader><DialogTitle>{item ? "Edit item" : "Add item"}</DialogTitle></DialogHeader>
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <div className="space-y-1"><Label htmlFor="supply-name">Item</Label><Input id="supply-name" value={name} maxLength={120} onChange={e => setName(e.target.value)} placeholder="Paper towels" autoFocus required /></div>
      <div className="space-y-1"><Label>Location</Label><Select value={where} onValueChange={setWhere}><SelectTrigger aria-label="Location"><SelectValue /></SelectTrigger><SelectContent>
        <SelectItem value={OURS}>Our stock</SelectItem>{properties.map(p => <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>)}
      </SelectContent></Select></div>
      <div className="space-y-1"><Label>Level</Label><Select value={level} onValueChange={v => setLevel(v as SupplyLevel)}><SelectTrigger aria-label="Level"><SelectValue /></SelectTrigger><SelectContent>
        {SUPPLY_LEVELS.map(l => <SelectItem key={l.value} value={l.value}>{l.label}</SelectItem>)}
      </SelectContent></Select></div>
      <div className="space-y-1"><Label htmlFor="supply-notes">Notes</Label><Textarea id="supply-notes" rows={2} maxLength={500} value={notes} onChange={e => setNotes(e.target.value)} placeholder="Brand, where to buy, reimbursed by owner…" /></div>
      <DialogFooter className="gap-2 sm:justify-between">
        {item ? (confirmDelete
          ? <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>Yes, remove it</Button>
          : <Button type="button" variant="ghost" className="gap-1.5 text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" />Remove</Button>) : <span />}
        <div className="flex gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={save.isPending || !name.trim()}>Save</Button></div>
      </DialogFooter>
    </form>
  </DialogContent></Dialog>;
}
