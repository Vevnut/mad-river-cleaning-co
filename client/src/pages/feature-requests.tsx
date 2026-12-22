import { useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronRight, Lightbulb, Plus, Trash2 } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PATCH_NOTES, type PatchNote } from "@/lib/patch-notes";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

type Status = "new" | "in_progress" | "done" | "declined";
type FeatureRequest = { id: number; title: string; details: string; status: Status; answer: string; createdAt: string; createdBy: string; updatedAt: string; updatedBy: string };
const STATUSES: { value: Status; label: string; badge: string }[] = [
  { value: "new", label: "New", badge: "bg-status-scheduled-bg text-status-scheduled" },
  { value: "in_progress", label: "In progress", badge: "bg-status-in-progress-bg text-status-in-progress" },
  { value: "done", label: "Done", badge: "bg-status-completed-bg text-status-completed" },
  { value: "declined", label: "Not doing", badge: "bg-status-canceled-bg text-status-canceled" },
];
const isOpen = (r: FeatureRequest) => r.status === "new" || r.status === "in_progress";
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const KIND_BADGE: Record<PatchNote["kind"], string> = { New: STATUSES[0].badge, Changed: STATUSES[1].badge, Fixed: STATUSES[2].badge, Removed: STATUSES[3].badge };
const noteDays = Array.from(new Set(PATCH_NOTES.map(n => n.date)));
const refresh = () => queryClient.invalidateQueries({ queryKey: ["/api/feature-requests"] });

export default function FeatureRequestsPage() {
  const { data: requests = [], isLoading, error } = useQuery<FeatureRequest[]>({ queryKey: ["/api/feature-requests"] });
  const [filter, setFilter] = useState("open"), [editing, setEditing] = useState<FeatureRequest | "new" | null>(null);
  const shown = requests.filter(r => filter === "all" || (filter === "open" ? isOpen(r) : r.status === filter));
  const openCount = requests.filter(isOpen).length;

  return <div className="p-4 md:p-6 space-y-4">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold" data-testid="text-page-title">Feature Requests</h1>
        <p className="text-sm text-muted-foreground">Changes you want made to this app, and where each one stands. Only the office sees this page.</p>
      </div>
      <Button onClick={() => setEditing("new")} className="gap-1.5" data-testid="button-add-request"><Plus className="h-4 w-4" />New request</Button>
    </div>
    <Tabs defaultValue="requests"><TabsList><TabsTrigger value="requests">Requests</TabsTrigger><TabsTrigger value="notes" data-testid="tab-patch-notes">Patch notes</TabsTrigger></TabsList>
    <TabsContent value="requests" className="space-y-4">
    <Select value={filter} onValueChange={setFilter}><SelectTrigger className="w-52" aria-label="Filter by status"><SelectValue /></SelectTrigger><SelectContent>
      <SelectItem value="open">Open ({openCount})</SelectItem>
      {STATUSES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
      <SelectItem value="all">All ({requests.length})</SelectItem>
    </SelectContent></Select>

    {isLoading ? <Skeleton className="h-40 w-full" /> : error ? <p role="alert" className="text-sm text-destructive">Couldn't load the requests. {error.message}</p>
      : !shown.length ? <div className="rounded-md border border-dashed p-10 text-center space-y-2">
        <Lightbulb className="h-6 w-6 mx-auto text-muted-foreground" />
        <p className="text-sm font-medium">{!requests.length ? "No requests yet." : filter === "open" ? "Nothing open." : "No requests match."}</p>
      </div> : <ul className="divide-y rounded-md border">{shown.map(r => {
        const s = STATUSES.find(x => x.value === r.status)!;
        return <li key={r.id}><button type="button" onClick={() => setEditing(r)} className="w-full space-y-1 p-3 text-left hover:bg-muted/50" data-testid={`row-request-${r.id}`}>
          <span className="flex flex-wrap items-center gap-2"><span className="min-w-0 break-words font-medium">{r.title}</span><Badge variant="outline" className={`border-transparent ${s.badge}`}>{s.label}</Badge></span>
          {r.details && <span className="block whitespace-pre-wrap break-words text-sm text-muted-foreground">{r.details}</span>}
          {r.answer && <span className="block whitespace-pre-wrap break-words text-sm"><span className="font-medium">Answer: </span>{r.answer}</span>}
          <span className="block text-xs text-muted-foreground">#{r.id} · Asked {day(r.createdAt)} by {r.createdBy}{r.updatedAt !== r.createdAt && ` · Updated ${day(r.updatedAt)} by ${r.updatedBy}`}</span>
        </button></li>;
      })}</ul>}
    </TabsContent>
    <TabsContent value="notes"><PatchNotes /></TabsContent></Tabs>
    {editing && <RequestDialog request={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
  </div>;
}

function PatchNotes() {
  return <div className="max-w-4xl space-y-3">
    <p className="text-sm text-muted-foreground">What changed, newest first. Refresh the page if a change isn't showing. If something doesn't work, add a request.</p>
    {noteDays.map((date, i) => { const notes = PATCH_NOTES.filter(n => n.date === date); return <details key={date} open={i === 0} className="group rounded-md border">
      <summary className="flex cursor-pointer list-none items-center gap-2 p-3 [&::-webkit-details-marker]:hidden">
        <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90" />
        <h2 className="font-semibold">{day(`${date}T12:00`)}</h2><span className="text-sm text-muted-foreground">{notes.length} change{notes.length === 1 ? "" : "s"}</span>
      </summary>
      <ul className="divide-y border-t">{notes.map(n => <li key={n.title} className="space-y-3 p-4 text-sm">
        <div className="space-y-1.5">
          <p className="flex items-center gap-2"><Badge variant="outline" className={`border-transparent ${KIND_BADGE[n.kind]}`}>{n.kind}</Badge><span className="text-xs text-muted-foreground">{n.where}</span></p>
          <h3 className="text-base font-semibold">{n.title}</h3>
          <p>{n.what}</p>
        </div>
        <div className="rounded-md bg-muted/50 p-3">
          <p className="mb-1.5 font-medium">How to test</p>
          <ol className="list-decimal space-y-1 pl-5">{n.test.map(t => <li key={t}>{t}</li>)}</ol>
        </div>
      </li>)}</ul>
    </details>; })}
  </div>;
}

function RequestDialog({ request, onClose }: { request: FeatureRequest | null; onClose: () => void }) {
  const { toast } = useToast();
  const [title, setTitle] = useState(request?.title ?? ""), [details, setDetails] = useState(request?.details ?? "");
  const [status, setStatus] = useState<Status>(request?.status ?? "new"), [answer, setAnswer] = useState(request?.answer ?? "");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const save = useMutation({
    mutationFn: async () => apiRequest(request ? "PATCH" : "POST", request ? `/api/feature-requests/${request.id}` : "/api/feature-requests", { title, details, status, answer }),
    onSuccess: () => { refresh(); onClose(); toast({ title: request ? "Request updated" : "Request added" }); },
    onError: (e: Error) => toast({ title: "Couldn't save", description: e.message, variant: "destructive" }),
  });
  const remove = useMutation({
    mutationFn: async () => apiRequest("DELETE", `/api/feature-requests/${request!.id}`),
    onSuccess: () => { refresh(); onClose(); toast({ title: "Request removed" }); },
    onError: (e: Error) => toast({ title: "Couldn't remove", description: e.message, variant: "destructive" }),
  });
  return <Dialog open onOpenChange={o => !o && onClose()}><DialogContent className="max-w-lg">
    <DialogHeader><DialogTitle>{request ? `Request #${request.id}` : "New request"}</DialogTitle></DialogHeader>
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <div className="space-y-1"><Label htmlFor="request-title">What would you like changed?</Label><Input id="request-title" value={title} maxLength={200} onChange={e => setTitle(e.target.value)} placeholder="Show the gate code on the job page" autoFocus={!request} required data-testid="input-request-title" /></div>
      <div className="space-y-1"><Label htmlFor="request-details">Details</Label><Textarea id="request-details" rows={5} maxLength={4000} value={details} onChange={e => setDetails(e.target.value)} placeholder="Which page it's on, what happens now, and what should happen instead" data-testid="input-request-details" /></div>
      {request && <>
        <div className="space-y-1"><Label>Status</Label><Select value={status} onValueChange={v => setStatus(v as Status)}><SelectTrigger aria-label="Status" data-testid="select-request-status"><SelectValue /></SelectTrigger><SelectContent>
          {STATUSES.map(s => <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>)}
        </SelectContent></Select></div>
        <div className="space-y-1"><Label htmlFor="request-answer">Answer</Label><Textarea id="request-answer" rows={3} maxLength={4000} value={answer} onChange={e => setAnswer(e.target.value)} placeholder="What was done, or why not" data-testid="input-request-answer" /></div>
      </>}
      <DialogFooter className="gap-2 sm:justify-between">
        {request ? (confirmDelete
          ? <Button type="button" variant="destructive" disabled={remove.isPending} onClick={() => remove.mutate()}>Yes, remove it</Button>
          : <Button type="button" variant="ghost" className="gap-1.5 text-destructive" onClick={() => setConfirmDelete(true)}><Trash2 className="h-4 w-4" />Remove</Button>) : <span />}
        <div className="flex gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={save.isPending || !title.trim()} data-testid="button-save-request">Save</Button></div>
      </DialogFooter>
    </form>
  </DialogContent></Dialog>;
}
