import { useEffect, useMemo, useState } from "react";
import { useParams, Link, useLocation } from "wouter";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  ArrowLeft, Home, Building2, Clock, User, DollarSign, Plus, X,
  CheckCircle2, Play, Ban, ListChecks, Receipt,
} from "lucide-react";
import type { Job, Property, Customer, Staff, JobTemplate, ServiceChecklist, Stay } from "@shared/schema";
import { TimeTick } from "@/components/time-tick";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { StatusBadge } from "@/components/status-badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Tooltip, TooltipContent, TooltipTrigger,
} from "@/components/ui/tooltip";
import { formatMoney, formatDate } from "@/lib/format";
import { JobPhotos } from "@/components/jobs/job-photos";
import { JobSubcontractor } from "@/components/jobs/job-subcontractor";
import { CleanerActivity, isOff, useTimeOff } from "@/components/jobs/cleaner-activity";
import { groupByRoom } from "@shared/checklist";
import { DeleteJobButton } from "@/components/jobs/delete-job-button";
import { tickedLine, timingLine } from "@/components/jobs/job-progress";
import { JobDeepClean } from "@/components/jobs/job-deep-clean";
import { InspectionCard } from "@/components/jobs/inspection-card";

const STATUS_ORDER: Job["status"][] = ["scheduled", "in_progress", "completed", "invoiced"];
const STATUS_LABELS: Record<Job["status"], string> = {
  scheduled: "Scheduled",
  in_progress: "In Progress",
  completed: "Completed",
  invoiced: "Invoiced",
  canceled: "Canceled",
};

export default function JobDetailPage() {
  const params = useParams<{ id: string }>();
  const jobId = Number(params.id);
  const { toast } = useToast();
  const [, navigate] = useLocation();

  const { data: job, isLoading } = useQuery<Job>({
    queryKey: ["/api/jobs", jobId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/jobs/${jobId}`);
      return res.json();
    },
  });
  const { data: property } = useQuery<Property>({
    queryKey: ["/api/properties", job?.propertyId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/properties/${job!.propertyId}`);
      return res.json();
    },
    enabled: !!job,
  });
  const { data: customer } = useQuery<Customer>({
    queryKey: ["/api/customers", job?.customerId],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/customers/${job!.customerId}`);
      return res.json();
    },
    enabled: !!job,
  });
  const { data: staffList = [] } = useQuery<Staff[]>({ queryKey: ["/api/staff"] });
  const { data: templates = [] } = useQuery<JobTemplate[]>({ queryKey: ["/api/job-templates"] });
  const { data: allItems = [] } = useQuery<ServiceChecklist[]>({
    queryKey: ["/api/jobs", jobId, "checklist"],
    queryFn: async () => {
      const res = await apiRequest("GET", `/api/jobs/${jobId}/checklist`);
      return res.json();
    },
    enabled: !!job,
  });

  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("");
  const [durationMinutes, setDurationMinutes] = useState(0);
  const [assignedStaffId, setAssignedStaffId] = useState<string>("none");
  const { data: timeOff = [] } = useTimeOff();
  const [internalNotes, setInternalNotes] = useState("");
  const [customerNotes, setCustomerNotes] = useState("");
  const [cleanerNotes, setCleanerNotes] = useState("");
  // Late checkout belongs to the stay (it moves the job); early check-in is the job's own.
  const { data: stays = [] } = useQuery<Stay[]>({ queryKey: ["/api/stays"], enabled: !!job?.stayId });
  const stay = job?.stayId ? stays.find(s => s.id === job.stayId) : undefined;
  const [lateCheckout, setLateCheckout] = useState("");
  const [earlyCheckIn, setEarlyCheckIn] = useState("");
  useEffect(() => { setLateCheckout(stay?.checkOutTime ?? ""); }, [stay?.id, stay?.checkOutTime]);
  const [newChecklistLabel, setNewChecklistLabel] = useState("");

  useEffect(() => {
    if (job) {
      setScheduledDate(job.scheduledDate);
      setScheduledTime(job.scheduledTime);
      setDurationMinutes(job.durationMinutes);
      setAssignedStaffId(job.assignedStaffId ? String(job.assignedStaffId) : "none");
      setInternalNotes(job.internalNotes ?? "");
      setCustomerNotes(job.customerNotes ?? "");
      setCleanerNotes(job.cleanerNotes ?? "");
      setEarlyCheckIn(job.earlyCheckInTime ?? "");
    }
  }, [job?.id]);

  const updateJob = useMutation({
    mutationFn: async (data: Partial<Job>) => {
      const res = await apiRequest("PATCH", `/api/jobs/${jobId}`, data);
      return res.json();
    },
    onSuccess: (_job, data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs", jobId] });
      queryClient.invalidateQueries({ queryKey: ["/api/stay-jobs"] });
      queryClient.invalidateQueries({ predicate: q => String(q.queryKey[0]).includes("cleaner-activity") });
      toast({ title: "assignedStaffId" in data && Object.keys(data).length === 1 ? (data.assignedStaffId ? "Cleaner assigned" : "Cleaner removed") : "Job updated" });
    },
    onError: (err: Error) => toast({ title: "Failed to update job", description: err.message, variant: "destructive" }),
  });

  const [newChecklistRoom, setNewChecklistRoom] = useState("");
  const addChecklistItem = useMutation({
    mutationFn: async (label: string) => {
      // Inside a room, it goes right after that room's last task; otherwise at the end.
      const inRoom = checklist.filter((c) => (c.section ?? "") === newChecklistRoom);
      const after = inRoom.length ? Math.max(...inRoom.map((c) => c.sortOrder)) : Math.max(-1, ...checklist.map((c) => c.sortOrder));
      const res = await apiRequest("POST", "/api/checklist-items", {
        jobId, label, isCompleted: false, sortOrder: after + 1, section: newChecklistRoom,
      });
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs", jobId, "checklist"] });
      setNewChecklistLabel("");
    },
  });

  const toggleChecklistItem = useMutation({
    mutationFn: async ({ id, isCompleted }: { id: number; isCompleted: boolean }) => {
      const res = await apiRequest("PATCH", `/api/checklist-items/${id}`, { isCompleted });
      return res.json();
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/jobs", jobId, "checklist"] }),
  });

  // Inspection: 1 passed, 0 failed, null clears it.
  const inspect = useMutation({
    mutationFn: async ({ id, inspectionPassed }: { id: number; inspectionPassed: number | null }) => (await apiRequest("PATCH", `/api/checklist-items/${id}`, { inspectionPassed })).json(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/jobs", jobId, "checklist"] }),
    onError: (e: Error) => toast({ title: "Couldn't save the inspection", description: e.message, variant: "destructive" }),
  });

  // Required items must be ticked before the cleaner can mark the job complete.
  const setRequired = useMutation({
    mutationFn: async ({ id, required }: { id: number; required: boolean }) => (await apiRequest("PATCH", `/api/checklist-items/${id}`, { required })).json(),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/jobs", jobId, "checklist"] }),
  });

  const deleteChecklistItem = useMutation({
    mutationFn: async (id: number) => apiRequest("DELETE", `/api/checklist-items/${id}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["/api/jobs", jobId, "checklist"] }),
  });

  const generateInvoice = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", `/api/invoices/generate-from-job/${jobId}`, {});
      return res.json();
    },
    onSuccess: (invoice) => {
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs", jobId] });
      queryClient.invalidateQueries({ queryKey: ["/api/invoices"] });
      toast({ title: "Invoice generated", description: `Created ${invoice.invoiceNumber}.` });
      navigate(`/invoices/${invoice.id}`);
    },
    onError: (err: Error) => toast({ title: "Failed to generate invoice", description: err.message, variant: "destructive" }),
  });

  // The cleaning checklist; inspection-only items have their own card.
  const checklist = allItems.filter((c) => !c.inspectionOnly);
  const completedCount = checklist.filter((c) => c.isCompleted).length;

  const handleSaveSchedule = async () => {
    const lateChanged = !!stay && lateCheckout !== (stay.checkOutTime ?? "");
    if (lateChanged) {
      // The stay moves its job to start at the new check-out; take that time back rather than overwrite it.
      try { await apiRequest("PATCH", `/api/stays/${stay!.id}`, { checkOutTime: lateCheckout || null }); }
      catch (err) { toast({ title: "Couldn't save the late checkout", description: (err as Error).message, variant: "destructive" }); return; }
      queryClient.invalidateQueries({ queryKey: ["/api/stays"] });
    }
    updateJob.mutate({
      scheduledDate,
      ...(lateChanged ? {} : { scheduledTime }),
      durationMinutes,
      assignedStaffId: assignedStaffId === "none" ? null : Number(assignedStaffId),
      earlyCheckInTime: earlyCheckIn || null,
    }, { onSuccess: (saved: Job) => { if (lateChanged && saved?.scheduledTime) setScheduledTime(saved.scheduledTime); } });
  };

  const handleSaveNotes = () => {
    updateJob.mutate({
      internalNotes: internalNotes || null,
      customerNotes: customerNotes || null,
      cleanerNotes: cleanerNotes || null,
    });
  };

  if (isLoading) {
    return (
      <div className="space-y-4 p-4 md:p-6">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </div>
    );
  }

  if (!job) {
    return (
      <div className="p-6">
        <p className="text-sm text-muted-foreground">Job not found.</p>
        <Link href="/jobs" className="text-sm text-primary hover:underline">Back to Jobs</Link>
      </div>
    );
  }

  const staffById = (id: number | null) => staffList.find((s) => s.id === id);
  const currentStepIndex = STATUS_ORDER.indexOf(job.status);
  const isCanceled = job.status === "canceled";

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/jobs">
          <Button size="icon" variant="ghost" data-testid="button-back-jobs">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <h1 className="text-xl font-semibold min-w-0 basis-full sm:basis-auto sm:flex-1 truncate" data-testid="text-job-title">
          {property?.name ?? `Property #${job.propertyId}`}
        </h1>
        <StatusBadge status={job.status} />
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {property && (
          <Link href={`/properties/${property.id}`} className="flex items-center gap-1.5 hover:text-foreground hover:underline" data-testid="link-job-property">
            <Home className="h-3.5 w-3.5" /> {property.addressLine1}, {property.city}
          </Link>
        )}
        {customer && (
          <Link href={`/customers/${customer.id}`} className="flex items-center gap-1.5 hover:text-foreground hover:underline" data-testid="link-job-customer">
            <Building2 className="h-3.5 w-3.5" /> {customer.name}
          </Link>
        )}
      </div>

      {/* Status stepper */}
      <Card>
        <CardContent className="p-4">
          {isCanceled ? (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm text-status-canceled font-medium" data-testid="text-canceled-banner">
                This job was canceled.
              </p>
              <DeleteJobButton jobId={job.id} onDeleted={() => navigate("/jobs")} />
            </div>
          ) : (
            <div className="flex items-center" data-testid="status-stepper">
              {STATUS_ORDER.map((status, i) => (
                <div key={status} className="flex flex-1 items-center last:flex-none">
                  <div className="flex flex-col items-center gap-1">
                    <div
                      className={`flex h-7 w-7 items-center justify-center rounded-full border text-xs font-semibold ${
                        i <= currentStepIndex
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-muted text-muted-foreground"
                      }`}
                    >
                      {i < currentStepIndex ? <CheckCircle2 className="h-4 w-4" /> : i + 1}
                    </div>
                    <span className={`text-[10px] font-medium whitespace-nowrap ${i <= currentStepIndex ? "text-foreground" : "text-muted-foreground"}`}>
                      {STATUS_LABELS[status]}
                    </span>
                  </div>
                  {i < STATUS_ORDER.length - 1 && (
                    <div className={`h-px flex-1 mx-1 ${i < currentStepIndex ? "bg-primary" : "bg-border"}`} />
                  )}
                </div>
              ))}
            </div>
          )}

          <div className="flex flex-wrap gap-2 mt-4">
            {job.status === "scheduled" && (
              <Button size="sm" variant="outline" className="gap-1.5" onClick={() => updateJob.mutate({ status: "in_progress" })} data-testid="button-start-job">
                <Play className="h-3.5 w-3.5" /> Start Job
              </Button>
            )}
            {job.status === "in_progress" && (
              <Button size="sm" className="gap-1.5" onClick={() => updateJob.mutate({ status: "completed", completedAt: new Date().toISOString() })} data-testid="button-mark-complete">
                <CheckCircle2 className="h-3.5 w-3.5" /> Mark Complete
              </Button>
            )}
            {(job.status === "scheduled" || job.status === "in_progress") && (
              <Button size="sm" variant="outline" className="gap-1.5 text-status-overdue" onClick={() => updateJob.mutate({ status: "canceled" })} data-testid="button-cancel-job-detail">
                <Ban className="h-3.5 w-3.5" /> Cancel Job
              </Button>
            )}
            {job.status === "completed" ? (
              <Button
                size="sm"
                variant="outline"
                className="gap-1.5"
                onClick={() => navigate(`/invoices/new?jobId=${jobId}`)}
                disabled={generateInvoice.isPending}
                data-testid="button-generate-invoice"
              >
                <Receipt className="h-3.5 w-3.5" /> Generate Invoice
              </Button>
            ) : job.status === "invoiced" ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button size="sm" variant="outline" disabled className="gap-1.5" data-testid="button-generate-invoice">
                      <Receipt className="h-3.5 w-3.5" /> Generate Invoice
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  This job has already been invoiced.
                </TooltipContent>
              </Tooltip>
            ) : (
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Button size="sm" variant="outline" disabled className="gap-1.5" data-testid="button-generate-invoice">
                      <Receipt className="h-3.5 w-3.5" /> Generate Invoice
                    </Button>
                  </span>
                </TooltipTrigger>
                <TooltipContent>
                  Mark this job Complete before generating an invoice.
                </TooltipContent>
              </Tooltip>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {/* Scheduling details */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Clock className="h-4 w-4 text-muted-foreground" /> Scheduling
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">Date</label>
                <Input type="date" value={scheduledDate} onChange={(e) => setScheduledDate(e.target.value)} data-testid="input-detail-date" />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground block mb-1">Time</label>
                <Input type="time" value={scheduledTime} onChange={(e) => setScheduledTime(e.target.value)} data-testid="input-detail-time" />
              </div>
            </div>
            <div className="space-y-3 rounded-md border p-3" data-testid="job-timing">
              {stay && <TimeTick label="Late checkout" value={lateCheckout} onChange={setLateCheckout} startAt="12:00" testId="job-late-checkout"
                hint="The guests leave late; on save, the cleaning moves to start then." />}
              <TimeTick label="Next guests check in early" value={earlyCheckIn} onChange={setEarlyCheckIn} startAt="14:00" testId="job-early-checkin"
                hint="The cleaning has to be done by then. The cleaner sees the time." />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">Assigned Staff <span className="font-normal">(saves when you pick)</span></label>
              <Select value={assignedStaffId} onValueChange={(v) => { setAssignedStaffId(v); updateJob.mutate({ assignedStaffId: v === "none" ? null : Number(v) }); }}>
                <SelectTrigger data-testid="select-detail-staff">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unassigned</SelectItem>
                  {staffList.map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>{s.name}{isOff(timeOff, scheduledDate, { staffId: s.id }) ? " (off this day)" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {assignedStaffId !== "none" && isOff(timeOff, scheduledDate, { staffId: Number(assignedStaffId) }) && <p className="mt-1 text-xs text-status-partial" data-testid="text-staff-off">Marked this day off in the cleaner app.</p>}
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground block mb-1">Inspector <span className="font-normal">(saves when you pick)</span></label>
              <Select value={job.inspectorStaffId ? String(job.inspectorStaffId) : "none"} onValueChange={(v) => updateJob.mutate({ inspectorStaffId: v === "none" ? null : Number(v) })}>
                <SelectTrigger data-testid="select-detail-inspector"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No inspector</SelectItem>
                  {[...staffList].sort((a, b) => Number(b.role === "inspector") - Number(a.role === "inspector")).map((s) => (
                    <SelectItem key={s.id} value={String(s.id)}>{s.name}{s.role === "inspector" ? " (inspector)" : ""}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button size="sm" onClick={handleSaveSchedule} disabled={updateJob.isPending} data-testid="button-save-schedule">
              Save Changes
            </Button>
          </CardContent>
        </Card>

        {/* Checklist */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base flex items-center justify-between">
              <span className="flex items-center gap-2">
                <ListChecks className="h-4 w-4 text-muted-foreground" /> Checklist
              </span>
              <span className="text-xs font-normal text-muted-foreground tabular-nums" data-testid="text-checklist-progress">
                {completedCount}/{checklist.length}
              </span>
            </CardTitle>
            {timingLine(job) && <p className="text-xs text-muted-foreground" data-testid="text-job-timing">{timingLine(job)}</p>}
          </CardHeader>
          <CardContent className="space-y-2">
            {checklist.length === 0 ? (
              <p className="text-sm text-muted-foreground py-2" data-testid="empty-checklist">No checklist items yet.</p>
            ) : (
              <div className="space-y-3">
                {groupByRoom(checklist).map((g) => (
                <div key={g.section || "_none"} data-testid={`job-checklist-room-${g.section || "none"}`}>
                {g.section && <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.section} <span className="font-normal tabular-nums">· {g.items.filter((i) => i.isCompleted).length}/{g.items.length}</span></p>}
              <ul className="space-y-1.5">
                {g.items.map((item) => (
                  <li key={item.id} className="flex items-center gap-2 group" data-testid={`checklist-item-${item.id}`}>
                    <Checkbox
                      checked={item.isCompleted}
                      onCheckedChange={(checked) => toggleChecklistItem.mutate({ id: item.id, isCompleted: !!checked })}
                      data-testid={`checkbox-checklist-${item.id}`}
                    />
                    <span className="flex-1 text-sm">
                      <span className={item.isCompleted ? "line-through text-muted-foreground" : ""}>{item.label}</span>
                      {item.completedAt && <span className="ml-2 text-xs text-muted-foreground" data-testid={`text-ticked-${item.id}`}>{tickedLine(item)}</span>}
                    </span>
                    <span className="flex shrink-0 gap-0.5" role="group" aria-label={`Inspection for ${item.label}`}>
                      {([[1, "Pass"], [0, "Fail"]] as const).map(([v, label]) => (
                        <button key={v} type="button" aria-pressed={item.inspectionPassed === v} disabled={inspect.isPending}
                          onClick={() => inspect.mutate({ id: item.id, inspectionPassed: item.inspectionPassed === v ? null : v })}
                          className={`rounded px-1.5 py-0.5 text-xs ${item.inspectionPassed === v ? (v ? "bg-status-completed-bg font-medium text-status-completed" : "bg-status-overdue-bg font-medium text-status-overdue") : "text-muted-foreground/70 hover:text-foreground"}`}
                          title={item.inspectionPassed === v ? "Click again to clear" : `Inspection: mark ${label.toLowerCase()}`}
                          data-testid={`button-inspect-${label.toLowerCase()}-${item.id}`}>{label}</button>
                      ))}
                    </span>
                    <button
                      onClick={() => setRequired.mutate({ id: item.id, required: !item.required })}
                      className={`rounded px-1.5 py-0.5 text-xs ${item.required ? "bg-status-overdue-bg font-medium text-status-overdue" : "text-muted-foreground/70 hover:text-foreground"}`}
                      title={item.required ? "Required: the cleaner must tick this before completing. Click to make optional." : "Click to make this required"}
                      data-testid={`button-required-checklist-${item.id}`}
                    >
                      {item.required ? "Required" : "Optional"}
                    </button>
                    <button
                      onClick={() => deleteChecklistItem.mutate(item.id)}
                      className="rounded p-1 text-muted-foreground/60 hover:text-destructive" aria-label={`Remove ${item.label}`} title="Remove this item from this job"
                      data-testid={`button-remove-checklist-${item.id}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
                </div>
                ))}
              </div>
            )}
            <div className="flex gap-2 pt-1">
              {groupByRoom(checklist).some((g) => g.section) && (
                <Select value={newChecklistRoom || "_none"} onValueChange={(v) => setNewChecklistRoom(v === "_none" ? "" : v)}>
                  <SelectTrigger className="h-9 w-36 shrink-0" aria-label="Room for the new item" data-testid="select-new-checklist-room"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="_none">No room</SelectItem>
                    {groupByRoom(checklist).filter((g) => g.section).map((g) => <SelectItem key={g.section} value={g.section}>{g.section}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
              <Input
                placeholder={newChecklistRoom ? `Add to ${newChecklistRoom}...` : "Add checklist item..."}
                value={newChecklistLabel}
                onChange={(e) => setNewChecklistLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && newChecklistLabel.trim()) {
                    e.preventDefault();
                    addChecklistItem.mutate(newChecklistLabel.trim());
                  }
                }}
                className="h-9 text-sm"
                data-testid="input-new-checklist-item"
              />
              <Button
                size="icon"
                variant="outline"
                className="h-9 w-9 shrink-0"
                disabled={!newChecklistLabel.trim() || addChecklistItem.isPending}
                onClick={() => addChecklistItem.mutate(newChecklistLabel.trim())}
                data-testid="button-add-checklist-item"
              >
                <Plus className="h-4 w-4" />
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      <InspectionCard jobId={job.id} items={allItems.filter((c) => c.inspectionOnly)} all={allItems} />

      {job.stayId && <p className="text-sm text-muted-foreground" data-testid="text-job-stay">
        This is the turnover cleaning for a guest stay. It moves when the stay's check-out date changes. <Link href="/stays" className="text-primary hover:underline">See stays</Link>
      </p>}

      <JobDeepClean jobId={jobId} propertyId={job.propertyId} />

      <CleanerActivity jobId={jobId} />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Notes for the cleaner</CardTitle>
          <p className="text-xs text-muted-foreground">Shown to the cleaner on this job, under "From the office". Never on invoices.</p>
        </CardHeader>
        <CardContent className="space-y-2">
          <Textarea
            value={cleanerNotes}
            onChange={(e) => setCleanerNotes(e.target.value)}
            rows={3}
            className="text-sm"
            placeholder="e.g. Owner arriving at 3pm, strip the bunk beds too, leave the welcome basket on the counter..."
            data-testid="textarea-cleaner-notes"
          />
          <Button size="sm" variant="outline" onClick={handleSaveNotes} disabled={updateJob.isPending} data-testid="button-save-cleaner-notes">
            Save Notes
          </Button>
        </CardContent>
      </Card>

      {/* Internal notes: staff only */}
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Internal Notes</CardTitle>
            <p className="text-xs text-muted-foreground">Staff-only, never shown to the customer.</p>
          </CardHeader>
          <CardContent className="space-y-2">
            <Textarea
              value={internalNotes}
              onChange={(e) => setInternalNotes(e.target.value)}
              rows={3}
              className="text-sm"
              data-testid="textarea-internal-notes"
            />
            <Button size="sm" variant="outline" onClick={handleSaveNotes} disabled={updateJob.isPending} data-testid="button-save-internal-notes">
              Save Notes
            </Button>
          </CardContent>
        </Card>
      <JobSubcontractor jobId={job.id} jobPrice={job.price} jobDate={job.scheduledDate} />


      {/* Damage, final walkthrough and inspection photos (private to the workspace) */}
      <JobPhotos
        jobId={job.id}
        damageNotes={job.damageNotes ?? null}
        onSaveDamageNotes={(damageNotes) => updateJob.mutate({ damageNotes })}
        saving={updateJob.isPending}
        inspection
      />
    </div>
  );
}
