import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { AlarmClock, ArrowLeft, Award, BedDouble, Car, Check, ChevronDown, Clock, Copy, ExternalLink, Flag, Info, KeyRound, ListChecks, MapPin, Navigation, Package, Phone, PlayCircle, StickyNote, Wifi } from "lucide-react";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { StatusBadge } from "@/components/status-badge";
import { JobPhotos, type Photo } from "@/components/jobs/job-photos";
import { businessDate, formatMoney } from "@/lib/format";
import { type CleanerJob, type CleanerMe, LIVE, addressLine, bathsLine, bedsLine, clockTime, dial, elapsed, formatDay, formatTime, jobTypeLabel, mapsUrl } from "@/lib/cleaner";
import { DeepCleanSection, HouseSuppliesSection, IssuesSection } from "@/components/cleaner/job-extras";
import { groupByRoom } from "@shared/checklist";

function Section({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="flex items-center gap-2 text-base">{icon}{title}</CardTitle></CardHeader>
      <CardContent className="space-y-2 text-sm">{children}</CardContent>
    </Card>
  );
}
const Text = ({ children }: { children: string }) => <p className="whitespace-pre-wrap">{children}</p>;
/** One-tap copy for the Wi-Fi password and house codes. Some phones block the clipboard; the text is selectable either way. */
function CopyButton({ value, label, testId = "button-copy-wifi" }: { value: string; label: string; testId?: string }) {
  const { toast } = useToast();
  return <Button type="button" variant="outline" size="sm" className="h-8 gap-1" aria-label={`Copy ${label}`} data-testid={testId}
    onClick={() => navigator.clipboard?.writeText(value).then(() => toast({ title: `${label} copied` }), () => toast({ title: "Couldn't copy", description: "Press and hold the text to copy it instead." }))}>
    <Copy className="h-3.5 w-3.5" />Copy</Button>;
}
const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

type StepState = "done" | "current" | "todo";
/** The visit as four steps across the top: tap one to jump to it. */
function Steps({ steps }: { steps: { id: string; label: string; detail: string; state: StepState }[] }) {
  return (
    <nav aria-label="Job steps" className="sticky top-[3.75rem] z-10 -mx-4 border-b bg-background/95 px-4 py-2 backdrop-blur" data-testid="cleaner-steps">
      <ol className="grid grid-cols-4 gap-1">
        {steps.map((s, i) => (
          <li key={s.id}>
            <button type="button" onClick={() => scrollTo(s.id)} aria-current={s.state === "current" ? "step" : undefined} data-testid={`step-${s.id}`}
              className={`flex w-full flex-col items-center gap-1 rounded-lg px-1 py-1.5 text-center transition-colors ${s.state === "current" ? "bg-primary/10" : "hover:bg-accent"}`}>
              <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${s.state === "done" ? "bg-status-completed text-white" : s.state === "current" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>
                {s.state === "done" ? <Check className="h-4 w-4" /> : i + 1}
              </span>
              <span className={`text-[11px] font-semibold leading-none ${s.state === "todo" ? "text-muted-foreground" : ""}`}>{s.label}</span>
              <span className="text-[10px] leading-none text-muted-foreground">{s.detail}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export default function CleanerJobPage({ params }: { params: { id: string } }) {
  const id = Number(params.id);
  const { toast } = useToast();
  const [confirming, setConfirming] = useState(false);
  const key = ["/api/cleaner/jobs", id];
  const { data: job, isLoading, error } = useQuery<CleanerJob>({ queryKey: key, ...LIVE });
  // The same list the photo section shows, so the steps update the moment a photo is added.
  const { data: photos = [] } = useQuery<Photo[]>({ queryKey: ["/api/cleaner/jobs", id, "photos"] });
  const { data: me } = useQuery<CleanerMe>({ queryKey: ["/api/cleaner/me"] });
  const officePhone = me?.office.phone;
  const started = !!job && (!!job.startedAt || job.status !== "scheduled");
  // Job info is open until the job is started, then tucks away (tap to reopen).
  const [infoOpen, setInfoOpen] = useState<boolean | null>(null);
  useEffect(() => { setInfoOpen(null); }, [id]);
  const showInfo = infoOpen ?? !started;

  // Every change returns the updated job; the list and pay totals refresh behind it.
  const send = async (method: string, path: string, body?: unknown) => (await apiRequest(method, path, body)).json() as Promise<CleanerJob>;
  const saved = (message?: string) => (updated: CleanerJob) => {
    queryClient.setQueryData(key, updated);
    queryClient.invalidateQueries({ queryKey: ["/api/cleaner/jobs"], exact: true });
    queryClient.invalidateQueries({ queryKey: ["/api/cleaner/me"] });
    if (message) toast({ title: message });
  };
  const failed = (err: Error) => toast({ title: "Couldn't save", description: err.message, variant: "destructive" });
  const notes = useMutation({ mutationFn: (damageNotes: string) => send("PATCH", `/api/cleaner/jobs/${id}`, { damageNotes }), onSuccess: saved("Damage notes saved"), onError: failed });
  const complete = useMutation({ mutationFn: () => send("POST", `/api/cleaner/jobs/${id}/complete`), onSuccess: saved("Job marked complete"), onError: failed });
  const start = useMutation({
    mutationFn: () => send("POST", `/api/cleaner/jobs/${id}/start`),
    onSuccess: (u) => { saved("Job started")(u); setInfoOpen(false); setTimeout(() => scrollTo("step-checklist"), 50); },
    onError: failed,
  });
  // One path for the extra sections (deep cleaning, supplies, messages); resolves true when saved.
  const extra = useMutation({ mutationFn: ({ path, body }: { path: string; body: unknown; message?: string }) => send("POST", path, body) });
  const sendExtra = (path: string, body: unknown, message?: string) =>
    extra.mutateAsync({ path, body, message }).then(updated => { saved(message)(updated); return true; }, err => { failed(err); return false; });
  const tick = useMutation({
    mutationFn: ({ itemId, isCompleted }: { itemId: number; isCompleted: boolean }) => send("PATCH", `/api/cleaner/jobs/${id}/checklist/${itemId}`, { isCompleted }),
    onSuccess: saved(), onError: failed,
  });

  const back = (
    <Link href="/"><Button variant="ghost" size="sm" className="-ml-2 gap-1"><ArrowLeft className="h-4 w-4" /> My jobs</Button></Link>
  );
  if (isLoading) return <div className="mx-auto max-w-2xl space-y-3 p-4">{back}<Skeleton className="h-32 w-full" /><Skeleton className="h-48 w-full" /></div>;
  if (error || !job) return <div className="mx-auto max-w-2xl space-y-3 p-4">{back}<p className="text-sm text-muted-foreground">This job isn't on your list. It may have been reassigned or canceled.</p></div>;

  const p = job.property, beds = bedsLine(p.beds);
  const finished = job.status === "completed" || job.status === "invoiced";
  const canComplete = job.canEdit && (job.status === "scheduled" || job.status === "in_progress");
  const canStart = job.canEdit && job.status === "scheduled";
  const missingRequired = job.checklistItems.filter(i => i.required && !i.isCompleted);
  const finalPhotos = photos.filter(ph => ph.section === "final_walkthrough").length;
  const today = businessDate();
  // Photos the office asked for that still need one: each blocks finishing, like the final walkthrough photo.
  const openRequests = job.photoRequests.filter(r => !photos.some(ph => ph.requestId === r.id));
  const { done, total } = job.checklist;
  const checklistOk = missingRequired.length === 0 && (total === 0 || done === total);
  const blockers = [...missingRequired.map(i => i.label), ...(finalPhotos ? [] : ["Add a Final Walkthrough photo of the finished clean"]), ...openRequests.map(r => `Photo the office asked for: ${r.note}`)];

  // Where the visit is: the first step not done yet is the current one.
  const states = [started, checklistOk, finalPhotos > 0 && !openRequests.length, finished];
  const current = states.findIndex(s => !s);
  const state = (i: number): StepState => (states[i] ? "done" : i === current ? "current" : "todo");
  const steps = [
    { id: "step-arrive", label: "Arrive", detail: job.startedAt ? clockTime(job.startedAt) : started ? "Started" : "Start job", state: state(0) },
    { id: "step-checklist", label: "Checklist", detail: total ? `${done}/${total}` : "None", state: state(1) },
    { id: "step-photos", label: "Photos", detail: openRequests.length ? `${openRequests.length} asked` : finalPhotos ? `${finalPhotos} final` : "Needed", state: state(2) },
    { id: "step-finish", label: "Finish", detail: finished ? "Done" : blockers.length ? `${blockers.length} left` : "Ready", state: state(3) },
  ];

  return (
    <div className="mx-auto max-w-2xl space-y-4 p-4 pb-[calc(6rem+env(safe-area-inset-bottom))]">
      {back}
      <div className="space-y-1" id="step-arrive">
        <div className="flex flex-wrap items-center gap-2"><h1 className="text-xl font-semibold">{p.name}</h1><StatusBadge status={job.status} /></div>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
          <span>{formatDay(job.scheduledDate)}</span>
          <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{formatTime(job.scheduledTime)}</span>
          <span>{jobTypeLabel(job.jobType)}</span>
        </p>
        {job.pay != null && <p className="text-sm font-medium">You earn {formatMoney(job.pay)}</p>}
        {job.startedAt && <p className="text-sm text-muted-foreground" data-testid="text-cleaner-started">
          Started {clockTime(job.startedAt)}{job.completedAt ? ` · finished ${clockTime(job.completedAt)} · ${elapsed(job.startedAt, job.completedAt)} on site` : ""}
        </p>}
      </div>

      <Steps steps={steps} />

      {job.cleanerNotes && <Section icon={<StickyNote className="h-4 w-4 text-primary" />} title="From the office"><Text>{job.cleanerNotes}</Text></Section>}
      {(job.timeline.earlyCheckIn || job.timeline.checkOut) && <div className="flex items-start gap-2 rounded-md border border-status-overdue/40 bg-status-overdue-bg p-3 text-sm font-medium text-status-overdue" data-testid="cleaner-timeline">
        <AlarmClock className="mt-0.5 h-4 w-4 shrink-0" />
        <div>{job.timeline.checkOut && <p>Guests check out: {formatTime(job.timeline.checkOut)}</p>}
          {job.timeline.earlyCheckIn && <p>Guests arrive early: {formatTime(job.timeline.earlyCheckIn)}</p>}</div>
      </div>}
      {job.inspection && <Section icon={<Award className="h-4 w-4 text-primary" />} title="Inspection">
        <p className="text-base font-semibold" data-testid="text-inspection-grade">{job.inspection.percent}% passed</p>
        <p className="text-muted-foreground">{job.inspection.passed} of {job.inspection.inspected} checked items passed.</p>
      </Section>}

      {/* Job info: where, how to get in, guests, the house. Open before starting, tucked away after. */}
      <Card data-testid="card-job-info">
        <button type="button" onClick={() => setInfoOpen(!showInfo)} aria-expanded={showInfo} className="flex w-full items-center gap-3 p-4 text-left" data-testid="button-toggle-job-info">
          <MapPin className="h-4 w-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold">Job info</span>
            {!showInfo && <span className="block truncate text-xs text-muted-foreground">{p.addressLine1}, {p.city} · entry, {p.houseCodes.length ? "codes, " : ""}{p.wifiNetwork || p.wifiPassword ? "Wi-Fi, " : ""}beds</span>}
          </span>
          <ChevronDown className={`h-4 w-4 shrink-0 text-muted-foreground transition-transform ${showInfo ? "rotate-180" : ""}`} />
        </button>
        {showInfo && <CardContent className="space-y-4 pt-0 text-sm">
          <div className="space-y-2">
            <p>{addressLine(p)}</p>
            <div className={`grid gap-2 ${officePhone ? "grid-cols-2" : "grid-cols-1"}`}>
              <Button asChild variant="outline" className="h-11 gap-1.5" data-testid="link-cleaner-directions">
                <a href={mapsUrl(p)} target="_blank" rel="noreferrer"><Navigation className="h-4 w-4" /> Directions</a>
              </Button>
              {officePhone && <Button asChild variant="outline" className="h-11 gap-1.5"><a href={`tel:${dial(officePhone)}`}><Phone className="h-4 w-4" /> Call office</a></Button>}
            </div>
            {p.listingUrl && <Button asChild variant="outline" className="h-11 w-full gap-1.5" data-testid="link-cleaner-listing">
              <a href={p.listingUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4" /> Open listing</a>
            </Button>}
          </div>
          <div className="space-y-1 border-t pt-3">
            <p className="flex items-center gap-2 font-medium"><KeyRound className="h-4 w-4 text-primary" />Getting in</p>
            <Text>{p.entryInstructions || "No entry instructions yet. Ask the office."}</Text>
            {p.accessNotes && <Text>{p.accessNotes}</Text>}
            {p.houseCodes.length > 0 && <ul className="space-y-1 pt-1" data-testid="cleaner-house-codes">
              {p.houseCodes.map((c, i) => <li key={i} className="flex flex-wrap items-center gap-2">
                <span>{c.label}: <span className="select-all break-all font-mono font-medium">{c.code}</span></span>
                <CopyButton value={c.code} label={`${c.label} code`} testId={`button-copy-code-${i}`} />
              </li>)}
            </ul>}
          </div>
          {p.parkingNotes && <div className="space-y-1 border-t pt-3" data-testid="cleaner-parking">
            <p className="flex items-center gap-2 font-medium"><Car className="h-4 w-4 text-primary" />Parking</p>
            <Text>{p.parkingNotes}</Text>
          </div>}
          {(p.wifiNetwork || p.wifiPassword) && <div className="space-y-1 border-t pt-3" data-testid="cleaner-wifi">
            <p className="flex items-center gap-2 font-medium"><Wifi className="h-4 w-4 text-primary" />Wi-Fi</p>
            {p.wifiNetwork && <p>Network: <span className="select-all font-medium">{p.wifiNetwork}</span></p>}
            {p.wifiPassword && <div className="flex flex-wrap items-center gap-2"><span>Password: <span className="select-all break-all font-mono font-medium">{p.wifiPassword}</span></span><CopyButton value={p.wifiPassword} label="Wi-Fi password" /></div>}
          </div>}
          {p.houseNotes && <div className="space-y-1 border-t pt-3" data-testid="cleaner-house-notes">
            <p className="flex items-center gap-2 font-medium"><Info className="h-4 w-4 text-primary" />Good to know</p>
            <Text>{p.houseNotes}</Text>
          </div>}
          <div className="space-y-1 border-t pt-3">
            <p className="flex items-center gap-2 font-medium"><BedDouble className="h-4 w-4 text-primary" />The property</p>
            <p>{p.bedrooms} bedroom · {bathsLine(p)} · sleeps {p.maxOccupancy}</p>
            {beds && <p className="text-muted-foreground">Beds: {beds}</p>}
          </div>
          {p.supplyNotes && <div className="space-y-1 border-t pt-3">
            <p className="flex items-center gap-2 font-medium"><Package className="h-4 w-4 text-primary" />Supplies</p>
            <Text>{p.supplyNotes}</Text>
          </div>}
        </CardContent>}
      </Card>

      {/* Step 2: the checklist, front and center. */}
      <Card id="step-checklist" className="scroll-mt-32" data-testid="card-cleaner-checklist">
        <CardHeader className="space-y-2 pb-2">
          <CardTitle className="flex items-center justify-between gap-2 text-base">
            <span className="flex items-center gap-2"><ListChecks className="h-4 w-4 text-primary" />Checklist</span>
            <span className="text-sm font-normal tabular-nums text-muted-foreground">{done} of {total}</span>
          </CardTitle>
          {total > 0 && <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Checklist progress">
            <div className={`h-full rounded-full transition-all ${done === total ? "bg-status-completed" : "bg-primary"}`} style={{ width: `${(done / total) * 100}%` }} />
          </div>}
          {missingRequired.length > 0 && <p className="text-xs text-status-overdue">{missingRequired.length} required item{missingRequired.length === 1 ? "" : "s"} left</p>}
        </CardHeader>
        <CardContent className="space-y-1 text-sm">
          {!total && <p className="text-muted-foreground">No checklist for this job.</p>}
          {groupByRoom(job.checklistItems).map(g => <div key={g.section || "_none"} className="space-y-1" data-testid={`cleaner-checklist-room-${g.section || "none"}`}>
            {g.section && <p className={`flex items-center justify-between gap-2 border-b px-2 pb-1 pt-3 text-xs font-semibold uppercase tracking-wide ${g.items.every(i => i.isCompleted) ? "text-status-completed" : "text-muted-foreground"}`}>
              <span>{g.section}</span><span className="tabular-nums">{g.items.filter(i => i.isCompleted).length}/{g.items.length}</span></p>}
          {g.items.map(item => (
            <label key={item.id} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-2 py-1 transition-colors ${item.isCompleted ? "bg-muted/40" : "hover:bg-accent"}`} data-testid={`checklist-item-${item.id}`}>
              <Checkbox className="h-6 w-6" checked={item.isCompleted} disabled={!job.canEdit || tick.isPending}
                onCheckedChange={v => tick.mutate({ itemId: item.id, isCompleted: v === true })} />
              <span className={`min-w-0 flex-1 text-[15px] ${item.isCompleted ? "text-muted-foreground line-through" : ""}`}>{item.label}</span>
              {item.required && !item.isCompleted && <span className="rounded bg-status-overdue-bg px-1.5 py-0.5 text-xs font-medium text-status-overdue">Required</span>}
            </label>
          ))}
          </div>)}
        </CardContent>
      </Card>

      <DeepCleanSection job={job} today={today} send={sendExtra} busy={extra.isPending} />
      <HouseSuppliesSection job={job} send={sendExtra} busy={extra.isPending} />

      {/* Step 3: photos. A final walkthrough photo is needed to finish. */}
      <div id="step-photos" className="scroll-mt-32 space-y-2">
        {!finished && <p className={`rounded-lg border px-3 py-2 text-sm ${finalPhotos ? "border-status-completed/40 bg-status-completed-bg text-status-completed" : "border-status-partial/40 bg-status-partial-bg text-status-partial"}`} data-testid="text-final-photo-status">
          {finalPhotos ? `${finalPhotos} final walkthrough photo${finalPhotos === 1 ? "" : "s"} added.` : "Add at least one Final Walkthrough photo of the finished clean before you finish."}
        </p>}
        <JobPhotos
          jobId={job.id} apiBase="/api/cleaner" readOnly={!job.canEdit} canDelete={photo => !!photo.mine}
          damageNotes={job.damageNotes} onSaveDamageNotes={damageNotes => notes.mutate(damageNotes)} saving={notes.isPending}
        />
      </div>

      <IssuesSection job={job} send={sendExtra} busy={extra.isPending} />
      <div id="step-finish" />

      {!job.canEdit && <p className="text-center text-sm text-muted-foreground">This job has been invoiced, so it can't be changed. Contact the office if something's wrong.</p>}
      {canComplete && (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-background/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur">
          <div className="mx-auto max-w-2xl">
            {canStart
              ? <Button className="w-full gap-2" size="lg" onClick={() => start.mutate()} disabled={start.isPending} data-testid="button-cleaner-start"><PlayCircle className="h-5 w-5" />Start job</Button>
              : <Button className="w-full gap-2" size="lg" variant={blockers.length ? "outline" : "default"} onClick={() => setConfirming(true)} disabled={complete.isPending} data-testid="button-cleaner-complete">
                  <Flag className="h-5 w-5" />{blockers.length ? `Finish job · ${blockers.length} to go` : "Finish job"}
                </Button>}
          </div>
        </div>
      )}

      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{blockers.length ? "Almost done" : "Finish this job?"}</AlertDialogTitle>
            <AlertDialogDescription asChild><div className="space-y-2">
              {blockers.length > 0 ? <>
                <p>Before you can finish:</p>
                <ul className="list-disc pl-5 text-foreground">{blockers.map(b => <li key={b}>{b}</li>)}</ul>
              </> : <p>
                {done < total ? `${total - done} optional checklist item(s) aren't ticked. ` : ""}
                The office will see it's done. Only the office can undo this.
              </p>}
            </div></AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{blockers.length ? "Back to the job" : "Not yet"}</AlertDialogCancel>
            {blockers.length > 0 && finalPhotos === 0 && missingRequired.length === 0 && <AlertDialogAction onClick={() => setTimeout(() => scrollTo("step-photos"), 50)} data-testid="button-go-to-photos">Add a photo</AlertDialogAction>}
            {blockers.length === 0 &&<AlertDialogAction onClick={() => complete.mutate()} data-testid="button-confirm-cleaner-complete">Finish job</AlertDialogAction>}
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
