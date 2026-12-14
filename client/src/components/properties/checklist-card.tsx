import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, DoorOpen, ListChecks, Plus, Trash2, X } from "lucide-react";
import type { JobTemplate } from "@shared/schema";
import { groupByRoom, templateChecklist } from "@shared/checklist";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FoldBody, FoldToggle, useFolded } from "@/components/fold";

type Item = { label: string; required: boolean; section: string };
/** A room and its tasks while editing. `general` is the "not in a room" group, kept first. */
type Room = { key: number; general: boolean; section: string; items: Item[] };
let nextKey = 1;

const toRooms = (items: Item[]): Room[] => groupByRoom(items)
  .map(g => ({ key: nextKey++, general: g.section === "", section: g.section, items: g.items.map(i => ({ ...i })) }))
  .sort((a, b) => Number(b.general) - Number(a.general));
const flatten = (rooms: Room[]): Item[] => rooms.flatMap(r => r.items.map(i => ({ label: i.label.trim(), required: i.required, section: r.general ? "" : r.section.trim() })));
const plain = (list: Item[]) => JSON.stringify(list.map(({ label, required, section }) => ({ label: label.trim(), required, section: (section ?? "").trim() })));

/** Add-a-task box under each room. */
function AddTask({ room, onAdd }: { room: string; onAdd: (label: string) => void }) {
  const [draft, setDraft] = useState("");
  const add = () => { if (draft.trim()) { onAdd(draft.trim()); setDraft(""); } };
  return <div className="flex gap-2 pl-7">
    <Input placeholder={room ? `Add a task in ${room}…` : "Add a task, e.g. Take out the trash"} value={draft} maxLength={300}
      onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); add(); } }} className="h-9" data-testid={`input-checklist-new-${room || "general"}`} />
    <Button size="icon" variant="outline" className="h-9 w-9 shrink-0" disabled={!draft.trim()} onClick={add} aria-label={room ? `Add task to ${room}` : "Add task"}><Plus className="h-4 w-4" /></Button>
  </div>;
}

/**
 * The property's cleaning checklist, built by the office and grouped by room (Kitchen, Main bath…).
 * Every new job at this house copies it (stays' turnover jobs too). Required items must be
 * ticked before the cleaner can finish.
 */
export function ChecklistCard({ propertyId }: { propertyId: number }) {
  const { toast } = useToast();
  const folded = useFolded();
  const key = [`/api/properties/${propertyId}/checklist`];
  const { data: saved, isLoading } = useQuery<(Item & { id: number })[]>({ queryKey: key });
  const { data: templates = [] } = useQuery<JobTemplate[]>({ queryKey: ["/api/job-templates"] });
  const [rooms, setRooms] = useState<Room[]>([]);
  const [newRoom, setNewRoom] = useState("");
  const [justSaved, setJustSaved] = useState(false);
  useEffect(() => { if (saved) setRooms(toRooms(saved)); }, [saved]);
  const items = flatten(rooms);
  const dirty = !!saved && plain(items) !== plain(saved);
  const named = rooms.filter(r => !r.general);
  const names = named.map(r => r.section.trim().toLowerCase()).filter(Boolean);
  const dupName = names.some((n, i) => names.indexOf(n) !== i);
  const unnamed = named.some(r => !r.section.trim());

  const fail = (title: string) => (e: Error) => toast({ title, description: e.message, variant: "destructive" });
  const save = useMutation({
    mutationFn: async () => (await apiRequest("PUT", key[0], { items: items.filter(i => i.label) })).json(),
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

  const editRoom = (k: number, change: (r: Room) => Room) => setRooms(list => list.map(r => (r.key === k ? change(r) : r)));
  const setItem = (k: number, i: number, change: Partial<Item>) => editRoom(k, r => ({ ...r, items: r.items.map((it, n) => (n === i ? { ...it, ...change } : it)) }));
  const moveItem = (k: number, i: number, by: number) => editRoom(k, r => { const n = [...r.items]; const [it] = n.splice(i, 1); n.splice(i + by, 0, it); return { ...r, items: n }; });
  const removeItem = (k: number, i: number) => editRoom(k, r => ({ ...r, items: r.items.filter((_, n) => n !== i) }));
  const addItem = (k: number, label: string) => editRoom(k, r => ({ ...r, items: [...r.items, { label, required: false, section: r.section }] }));
  const moveRoom = (k: number, by: number) => setRooms(list => {
    const i = list.findIndex(r => r.key === k), j = i + by;
    if (j < 0 || j >= list.length || list[j].general) return list;
    const n = [...list]; [n[i], n[j]] = [n[j], n[i]]; return n;
  });
  const removeRoom = (r: Room) => {
    if (r.items.length && !window.confirm(`Remove ${r.section.trim() || "this room"} and its ${r.items.length} task${r.items.length === 1 ? "" : "s"}?`)) return;
    setRooms(list => list.filter(x => x.key !== r.key));
  };
  const addRoom = () => {
    const name = newRoom.trim();
    if (!name) return;
    if (names.includes(name.toLowerCase())) { toast({ title: `There's already a room called ${name}` }); return; }
    setRooms(list => [...list, { key: nextKey++, general: false, section: name, items: [] }]);
    setNewRoom("");
  };
  const general = rooms.find(r => r.general);
  const addLoose = (fresh: Item[]) => setRooms(list => list.some(r => r.general)
    ? list.map(r => (r.general ? { ...r, items: [...r.items, ...fresh] } : r))
    : [{ key: nextKey++, general: true, section: "", items: fresh }, ...list]);
  const addTemplate = (id: string) => {
    const t = templates.find(t => String(t.id) === id);
    if (!t) return;
    const have = new Set(items.map(i => `${i.section}\n${i.label}`));
    const fresh = templateChecklist(t.defaultChecklist).filter(x => !have.has(`${x.section}\n${x.label}`));
    const loose = fresh.filter(x => !x.section).map(x => ({ ...x, required: false }));
    if (loose.length) addLoose(loose);
    // Template rooms join a room of the same name, or become new rooms.
    const roomed = fresh.filter(x => x.section);
    if (roomed.length) setRooms(list => {
      let next = list;
      for (const x of roomed) {
        const it = { label: x.label, required: false, section: x.section };
        next = next.some(r => !r.general && r.section.toLowerCase() === x.section.toLowerCase())
          ? next.map(r => (!r.general && r.section.toLowerCase() === x.section.toLowerCase() ? { ...r, items: [...r.items, { ...it, section: r.section }] } : r))
          : [...next, { key: nextKey++, general: false, section: x.section, items: [it] }];
      }
      return next;
    });
  };
  const requiredCount = items.filter(i => i.required).length;
  const roomCount = named.length;
  const savedRooms = saved ? new Set(saved.map(i => i.section).filter(Boolean)).size : 0;

  const row = (r: Room, it: Item, i: number) => <li key={i} className="flex items-center gap-2" data-testid={`row-property-checklist-${r.general ? "general" : r.key}-${i}`}>
    <span className="w-5 text-right text-xs tabular-nums text-muted-foreground">{i + 1}</span>
    <Input value={it.label} maxLength={300} onChange={e => setItem(r.key, i, { label: e.target.value })} className="h-9 flex-1" aria-label={`${r.section || "Checklist"} task ${i + 1}`} />
    <label className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground"><Switch checked={it.required} onCheckedChange={v => setItem(r.key, i, { required: v })} aria-label={`${r.section || "Checklist"} task ${i + 1} required`} />Required</label>
    <Button size="icon" variant="ghost" className="h-8 w-8" disabled={i === 0} onClick={() => moveItem(r.key, i, -1)} aria-label={`Move task ${i + 1} up`}><ArrowUp className="h-3.5 w-3.5" /></Button>
    <Button size="icon" variant="ghost" className="h-8 w-8" disabled={i === r.items.length - 1} onClick={() => moveItem(r.key, i, 1)} aria-label={`Move task ${i + 1} down`}><ArrowDown className="h-3.5 w-3.5" /></Button>
    <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => removeItem(r.key, i)} aria-label={`Remove task ${i + 1}`}><X className="h-3.5 w-3.5" /></Button>
  </li>;

  return <Card data-testid="card-property-checklist">
    <CardHeader className="pb-3">
      <CardTitle className="text-base flex items-center gap-2"><FoldToggle /><ListChecks className="h-4 w-4 text-muted-foreground" />Cleaning checklist
        {folded && saved && <span className="text-sm font-normal text-muted-foreground">· {saved.length ? `${saved.length} tasks${savedRooms ? ` in ${savedRooms} room${savedRooms === 1 ? "" : "s"}` : ""}${saved.some(i => i.required) ? `, ${saved.filter(i => i.required).length} required` : ""}` : "not set up"}</span>}</CardTitle>
      {!folded && <p className="text-sm text-muted-foreground">What cleaners tick off at this house, room by room. Every new job here copies it. Required tasks must be ticked before they can mark the job complete.</p>}
    </CardHeader>
    <FoldBody><CardContent className="space-y-4 text-sm">
      {isLoading ? <Skeleton className="h-24 w-full" /> : <>
        {!items.length && !roomCount && <p className="text-muted-foreground">No checklist yet, so jobs here use the Standard Turnover template's list. Add rooms (Kitchen, Main bath…) with their tasks, or start from a template below.</p>}

        {rooms.map((r, ri) => r.general
          ? (r.items.length > 0 && <section key={r.key} className="space-y-2" data-testid="checklist-room-general">
              {roomCount > 0 && <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Not in a room</p>}
              <ul className="space-y-1.5">{r.items.map((it, i) => row(r, it, i))}</ul>
              <AddTask room="" onAdd={l => addItem(r.key, l)} />
            </section>)
          : <section key={r.key} className="space-y-2 rounded-md border p-3" data-testid={`checklist-room-${ri}`}>
              <div className="flex items-center gap-2">
                <DoorOpen className="h-4 w-4 shrink-0 text-primary" />
                <Input value={r.section} maxLength={80} placeholder="Room name" onChange={e => editRoom(r.key, x => ({ ...x, section: e.target.value }))} className="h-9 flex-1 font-semibold" aria-label="Room name" data-testid={`input-room-name-${ri}`} />
                <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">{r.items.length} task{r.items.length === 1 ? "" : "s"}</span>
                <Button size="icon" variant="ghost" className="h-8 w-8" disabled={ri === 0 || rooms[ri - 1].general} onClick={() => moveRoom(r.key, -1)} aria-label={`Move ${r.section} up`}><ArrowUp className="h-3.5 w-3.5" /></Button>
                <Button size="icon" variant="ghost" className="h-8 w-8" disabled={ri === rooms.length - 1} onClick={() => moveRoom(r.key, 1)} aria-label={`Move ${r.section} down`}><ArrowDown className="h-3.5 w-3.5" /></Button>
                <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => removeRoom(r)} aria-label={`Remove ${r.section || "room"}`} data-testid={`button-remove-room-${ri}`}><Trash2 className="h-3.5 w-3.5" /></Button>
              </div>
              {r.items.length > 0 && <ul className="space-y-1.5">{r.items.map((it, i) => row(r, it, i))}</ul>}
              <AddTask room={r.section.trim() || "this room"} onAdd={l => addItem(r.key, l)} />
            </section>)}

        <div className="flex gap-2">
          <Input placeholder="Add a room, e.g. Kitchen, Main bath, Bunk room" value={newRoom} maxLength={80} onChange={e => setNewRoom(e.target.value)}
            onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); addRoom(); } }} className="h-9" data-testid="input-new-room" />
          <Button variant="outline" className="h-9 shrink-0 gap-1" disabled={!newRoom.trim()} onClick={addRoom} data-testid="button-add-room"><DoorOpen className="h-4 w-4" />Add room</Button>
        </div>
        {!general?.items.length && <button type="button" className="text-xs text-muted-foreground underline-offset-2 hover:underline"
          onClick={() => { const l = window.prompt("A task that isn't in a room (e.g. Take out the trash):"); if (l?.trim()) addLoose([{ label: l.trim(), required: false, section: "" }]); }} data-testid="button-add-loose-task">+ Add a task that isn't in a room</button>}

        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
          <Select value="" onValueChange={addTemplate}>
            <SelectTrigger className="h-9 w-56" aria-label="Add items from a template"><SelectValue placeholder="Add items from a template…" /></SelectTrigger>
            <SelectContent>{templates.map(t => <SelectItem key={t.id} value={String(t.id)}>{t.name}</SelectItem>)}</SelectContent>
          </Select>
          <div className="flex flex-wrap items-center gap-2">
            {items.length > 0 && <span className="text-xs text-muted-foreground">{items.length} tasks{roomCount ? ` in ${roomCount} room${roomCount === 1 ? "" : "s"}` : ""}{requiredCount ? `, ${requiredCount} required` : ""}</span>}
            {dirty && <Button variant="ghost" size="sm" onClick={() => saved && setRooms(toRooms(saved))}>Undo changes</Button>}
            <Button size="sm" disabled={!dirty || save.isPending || items.some(i => !i.label) || unnamed || dupName}
              onClick={() => save.mutate()} data-testid="button-save-property-checklist">{save.isPending ? "Saving…" : "Save checklist"}</Button>
          </div>
        </div>
        {dupName && <p className="text-xs text-destructive">Two rooms have the same name. Rename one.</p>}
        {unnamed && <p className="text-xs text-destructive">Every room needs a name.</p>}
        {named.some(r => r.section.trim() && !r.items.length) && <p className="text-xs text-muted-foreground">Add at least one task to each room. Empty rooms aren't saved.</p>}
        {(justSaved || (!dirty && !!saved?.length)) && <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 p-2.5">
          <p className="text-xs text-muted-foreground">Jobs already scheduled keep the list they were made with. Copy this list onto upcoming jobs here that no cleaner has started?</p>
          <Button size="sm" variant="outline" disabled={apply.isPending || dirty} onClick={() => apply.mutate()} data-testid="button-apply-property-checklist">Update upcoming jobs</Button>
        </div>}
      </>}
    </CardContent></FoldBody>
  </Card>;
}
