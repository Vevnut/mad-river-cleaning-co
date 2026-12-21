import { Link } from "wouter";
import { useEffect } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery } from "@tanstack/react-query";
import { z } from "zod";
import { apiRequest, queryClient } from "@/lib/queryClient";
import type { InsertStay, Property, Stay } from "@shared/schema";
import { useToast } from "@/hooks/use-toast";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import {
  Form, FormControl, FormDescription, FormField, FormItem, FormLabel, FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useState } from "react";
import { Trash2 } from "lucide-react";
import { TimeTick } from "@/components/time-tick";

export const PLATFORMS = ["airbnb", "vrbo", "booking_com", "direct", "other"] as const;
export const PLATFORM_LABELS: Record<(typeof PLATFORMS)[number], string> = {
  airbnb: "Airbnb",
  vrbo: "VRBO",
  booking_com: "Booking.com",
  direct: "Direct / Owner",
  other: "Other",
};

function addDaysISO(iso: string, n: number) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

const formSchema = z.object({
  propertyId: z.coerce.number().min(1, "Select a property"),
  guestName: z.string().min(1, "Guest name is required"),
  guestPhone: z.string().nullable().optional(),
  guestCount: z.coerce.number().nullable().optional(),
  platform: z.enum(PLATFORMS),
  checkInDate: z.string().min(1, "Check-in date is required"),
  checkOutDate: z.string().min(1, "Check-out date is required"),
  checkOutTime: z.string().optional(),
  checkInTime: z.string().optional(),
  nextCheckInTime: z.string().optional(),
  status: z.enum(["confirmed", "tentative", "canceled"]),
  notes: z.string().nullable().optional(),
}).refine((v) => v.checkOutDate > v.checkInDate, {
  message: "Check-out must be after check-in",
  path: ["checkOutDate"],
});

type FormValues = z.infer<typeof formSchema>;

function defaults(initialDate?: string, initialPropertyId?: number): FormValues {
  const checkIn = initialDate ?? new Date().toISOString().slice(0, 10);
  return {
    propertyId: initialPropertyId ?? 0,
    guestName: "",
    guestPhone: "",
    guestCount: null,
    platform: "airbnb",
    checkInDate: checkIn,
    checkOutDate: addDaysISO(checkIn, 3),
    checkOutTime: "",
    checkInTime: "",
    nextCheckInTime: "",
    status: "confirmed",
    notes: "",
  };
}

export function StayFormDialog({
  open,
  onOpenChange,
  initialDate,
  initialPropertyId,
  editStay,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialDate?: string;
  initialPropertyId?: number;
  editStay?: Stay | null;
}) {
  const { toast } = useToast();
  const isEdit = !!editStay;
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const { data: properties = [] } = useQuery<Property[]>({
    queryKey: ["/api/properties"],
    enabled: open,
  });

  // The early check-in lives on this stay's cleaning job.
  const { data: stayJobs = [] } = useQuery<StayJob[]>({ queryKey: ["/api/stay-jobs"], enabled: open && !!editStay });
  const savedNext = stayJobs.find(j => j.stayId === editStay?.id)?.earlyCheckInTime ?? "";

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema) as any,
    defaultValues: defaults(),
  });

  useEffect(() => {
    if (!open) return;
    if (editStay) {
      form.reset({
        propertyId: editStay.propertyId,
        guestName: editStay.guestName,
        guestPhone: editStay.guestPhone ?? "",
        guestCount: editStay.guestCount ?? null,
        platform: editStay.platform as any,
        checkInDate: editStay.checkInDate,
        checkOutDate: editStay.checkOutDate,
        checkOutTime: editStay.checkOutTime ?? "",
        checkInTime: editStay.checkInTime ?? "",
        nextCheckInTime: "",
        status: editStay.status as any,
        notes: editStay.notes ?? "",
      });
    } else {
      form.reset(defaults(initialDate, initialPropertyId));
    }
  }, [open, editStay, initialDate, initialPropertyId]);
  useEffect(() => { if (open && editStay) form.setValue("nextCheckInTime", savedNext); }, [open, editStay?.id, savedNext]);

  const saveMutation = useMutation({
    mutationFn: async (values: FormValues): Promise<Stay> => {
      const payload: InsertStay = {
        propertyId: Number(values.propertyId),
        guestName: values.guestName,
        guestPhone: values.guestPhone || null,
        guestCount: values.guestCount || null,
        platform: values.platform,
        checkInDate: values.checkInDate,
        checkOutDate: values.checkOutDate,
        checkOutTime: values.checkOutTime || null,
        checkInTime: values.checkInTime || null,
        status: values.status,
        notes: values.notes || null,
      };
      const body = { ...payload, nextCheckInTime: values.nextCheckInTime || null };
      const res = isEdit
        ? await apiRequest("PATCH", `/api/stays/${editStay!.id}`, body)
        : await apiRequest("POST", "/api/stays", body);
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/stays"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stay-jobs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: isEdit ? "Stay updated" : "Stay added" });
      onOpenChange(false);
    },
    onError: (err: Error) => {
      toast({ title: "Something went wrong", description: err.message, variant: "destructive" });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      await apiRequest("DELETE", `/api/stays/${editStay!.id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/stays"] });
      queryClient.invalidateQueries({ queryKey: ["/api/stay-jobs"] });
      queryClient.invalidateQueries({ queryKey: ["/api/jobs"] });
      toast({ title: "Stay deleted" });
      setConfirmDeleteOpen(false);
      onOpenChange(false);
    },
    onError: (err: Error) => {
      toast({ title: "Couldn't delete stay", description: err.message, variant: "destructive" });
    },
  });

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-lg max-h-[calc(100dvh-2rem)] overflow-y-auto" data-testid="dialog-stay-form">
          <DialogHeader>
            <DialogTitle>{isEdit ? "Edit Stay" : "New Stay"}</DialogTitle>
            <DialogDescription>
              Each stay gets a turnover cleaning job on its check-out day. Changing the check-out moves the job; canceling the stay cancels it.
            </DialogDescription>
          </DialogHeader>
          {isEdit && <StayJobLine stayId={editStay!.id} onOpen={() => onOpenChange(false)} />}
          <Form {...form}>
            <form onSubmit={form.handleSubmit((v) => saveMutation.mutate(v))} className="space-y-4">
              <FormField
                control={form.control}
                name="propertyId"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Property *</FormLabel>
                    <Select onValueChange={field.onChange} value={String(field.value || "")}>
                      <FormControl>
                        <SelectTrigger data-testid="select-stay-property">
                          <SelectValue placeholder="Select a property" />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        {properties.map((p) => (
                          <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="guestName"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Guest Name *</FormLabel>
                      <FormControl>
                        <Input {...field} placeholder="Jane Doe" data-testid="input-stay-guest-name" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="platform"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Platform *</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-stay-platform">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {PLATFORMS.map((p) => (
                            <SelectItem key={p} value={p}>{PLATFORM_LABELS[p]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <FormField
                  control={form.control}
                  name="checkInDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Check-in *</FormLabel>
                      <FormControl>
                        <Input type="date" {...field} data-testid="input-stay-checkin" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="checkOutDate"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Check-out *</FormLabel>
                      <FormControl>
                        <Input type="date" {...field} data-testid="input-stay-checkout" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="guestCount"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Guests</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          min={1}
                          {...field}
                          value={field.value ?? ""}
                          onChange={(e) => field.onChange(e.target.value === "" ? null : Number(e.target.value))}
                          data-testid="input-stay-guest-count"
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <div className="space-y-3 rounded-md border p-3" data-testid="stay-timing">
                <FormField control={form.control} name="checkOutTime" render={({ field }) => {
                  const usual = properties.find((p) => p.id === Number(form.watch("propertyId")))?.checkOutTime;
                  return (
                    <FormItem>
                      <TimeTick label="Late checkout" value={field.value ?? ""} onChange={field.onChange} startAt="12:00" testId="stay-late-checkout"
                        hint={`These guests leave late; the cleaning starts then. Unticked: the house's usual check-out${usual ? ` (${usual})` : ""}.`} />
                      <FormMessage />
                    </FormItem>
                  );
                }} />
                <FormField control={form.control} name="nextCheckInTime" render={({ field }) => (
                  <FormItem>
                    <TimeTick label="Next guests check in early" value={field.value ?? ""} onChange={field.onChange} startAt="14:00" testId="stay-early-checkin"
                      hint="The cleaning has to be done by then. The cleaner sees the time, nothing about the guests." />
                    <FormMessage />
                  </FormItem>
                )} />
                {/* Older way: an early arrival entered on the arriving stay. Shown only so it can be cleared. */}
                {!!form.watch("checkInTime") && <FormField control={form.control} name="checkInTime" render={({ field }) => (
                  <FormItem>
                    <TimeTick label="These guests arrived early (older setting)" value={field.value ?? ""} onChange={field.onChange} startAt="14:00" testId="stay-own-early-checkin"
                      hint="Set before the new box above existed. Untick it and tick Next guests check in early on the stay before instead." />
                  </FormItem>
                )} />}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <FormField
                  control={form.control}
                  name="guestPhone"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Guest Phone</FormLabel>
                      <FormControl>
                        <Input {...field} value={field.value ?? ""} placeholder="Optional" data-testid="input-stay-guest-phone" />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="status"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Status *</FormLabel>
                      <Select onValueChange={field.onChange} value={field.value}>
                        <FormControl>
                          <SelectTrigger data-testid="select-stay-status">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          <SelectItem value="confirmed">Confirmed</SelectItem>
                          <SelectItem value="tentative">Tentative</SelectItem>
                          <SelectItem value="canceled">Canceled</SelectItem>
                        </SelectContent>
                      </Select>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>

              <FormField
                control={form.control}
                name="notes"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Notes for the cleaner</FormLabel>
                    <FormControl>
                      <Textarea
                        {...field}
                        value={field.value ?? ""}
                        placeholder="e.g. Extra towels, strip the bunk beds"
                        rows={2}
                        data-testid="input-stay-notes"
                      />
                    </FormControl>
                    <p className="text-xs text-muted-foreground">Cleaners see this on the cleaning job. Don't put guest names or phone numbers here.</p>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <DialogFooter className="gap-2 sm:justify-between">
                {isEdit ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="text-destructive hover:text-destructive gap-1.5 sm:mr-auto"
                    onClick={() => setConfirmDeleteOpen(true)}
                    data-testid="button-delete-stay"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </Button>
                ) : <span />}
                <div className="flex gap-2">
                  <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="button-cancel-stay">
                    Cancel
                  </Button>
                  <Button type="submit" disabled={saveMutation.isPending} data-testid="button-submit-stay">
                    {saveMutation.isPending ? "Saving..." : isEdit ? "Save Changes" : "Add Stay"}
                  </Button>
                </div>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmDeleteOpen} onOpenChange={setConfirmDeleteOpen}>
        <AlertDialogContent data-testid="dialog-confirm-delete-stay">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this stay?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes {editStay?.guestName ?? "the guest"}'s booking from the calendar. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => deleteMutation.mutate()}
              data-testid="button-confirm-delete-stay"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

type StayJob = { jobId: number; stayId: number; status: string; scheduledDate: string; scheduledTime: string; cleaner: string | null; earlyCheckInTime?: string | null };

/** The stay's cleaning job: when, who, and a link to it (assign the cleaner there). */
function StayJobLine({ stayId, onOpen }: { stayId: number; onOpen: () => void }) {
  const { data = [] } = useQuery<StayJob[]>({ queryKey: ["/api/stay-jobs"] });
  const job = data.find(j => j.stayId === stayId);
  if (!job) return null;
  const day = new Date(`${job.scheduledDate}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-muted/40 p-3 text-sm" data-testid="text-stay-job">
      <span>
        <span className="font-medium">Cleaning job:</span> {day} at {job.scheduledTime}
        {" · "}{job.status === "canceled" ? "Canceled" : job.cleaner ?? <span className="text-status-overdue">No cleaner assigned</span>}
      </span>
      <Link href={`/jobs/${job.jobId}`} onClick={onOpen} className="text-primary hover:underline">{job.cleaner || job.status === "canceled" ? "Open job" : "Assign a cleaner"}</Link>
    </div>
  );
}
