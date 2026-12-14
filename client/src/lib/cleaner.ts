// What a cleaner login receives from /api/cleaner/* (server/cleaner.ts). No prices,
// invoices, customer contact details or internal notes are ever sent to cleaners.

export type CleanerPay = { earned: number; completedJobs: number; upcomingJobs: number; paid: number; owed: number; paidThisYear: number };
export type CleanerMe = {
  name: string; email: string; kind: "staff" | "subcontractor"; pay: CleanerPay | null;
  office: { name: string; phone: string; email: string };
};

/** Cleaners keep the app open all day: refresh their jobs when they come back to it, and every few minutes. */
export const LIVE = { staleTime: 60_000, refetchOnWindowFocus: true, refetchInterval: 5 * 60_000 } as const;
export const dial = (phone: string) => phone.replace(/[^\d+]/g, "");

export type CleanerAddress = { name: string; addressLine1: string; addressLine2: string | null; city: string; state: string; zip: string };
export type CleanerJobSummary = {
  id: number; scheduledDate: string; scheduledTime: string; jobType: string;
  status: "scheduled" | "in_progress" | "completed" | "invoiced"; startedAt: string | null; completedAt: string | null; unreadMessages: number;
  property: CleanerAddress; pay: number | null; checklist: { done: number; total: number };
};
export type CleanerJob = CleanerJobSummary & {
  cleanerNotes: string | null; damageNotes: string | null; supplyNotes: string | null; canEdit: boolean;
  property: CleanerAddress & {
    unitType: string; bedrooms: number; fullBathrooms: number | null; halfBathrooms: number | null; bathrooms: number;
    maxOccupancy: number; houseCodes: import("@shared/house-codes").HouseCode[]; listingUrl: string | null;
    beds: Record<"king" | "queen" | "full" | "twin" | "bunk" | "sofa", number>;
    entryInstructions: string; accessNotes: string | null; supplyNotes: string | null;
    wifiNetwork: string | null; wifiPassword: string | null; parkingNotes: string | null; houseNotes: string | null;
  };
  checklistItems: { id: number; label: string; isCompleted: boolean; required: boolean; section: string }[];
  photoRequests: CleanerPhotoRequest[];
  // Only times the office marked as special (HH:MM); normal check-in/out times aren't sent.
  timeline: { checkOut: string | null; earlyCheckIn: string | null };
  // The office's inspection: share of inspected checklist items that passed.
  inspection: { passed: number; inspected: number; percent: number } | null;
  startedAt: string | null;
  upkeep: { hasHotTub: boolean; tasks: import("@shared/upkeep").UpkeepTask[]; lastDone: Record<string, string>; thisJob: Record<string, { mine: boolean }> };
  supplies: CleanerSupply[];
  issues: { id: number; body: string; createdAt: string; mine: boolean; resolved: boolean; fromOffice: boolean; author: string }[];
};
export type CleanerPhotoRequest = { id: number; note: string; photos: number };
export type SupplyLevel = "stocked" | "low" | "very_low";
export const SUPPLY_LEVELS: { value: SupplyLevel; label: string }[] = [{ value: "stocked", label: "Stocked" }, { value: "low", label: "Low" }, { value: "very_low", label: "Very low" }];
export type CleanerSupply = { id: number; name: string; notes: string; level: SupplyLevel; low: boolean };
export type CleanerTimeOff = { id: number; startDate: string; endDate: string; note: string; jobs: { id: number; scheduledDate: string; propertyName: string }[] };
export type CleanerHistory = { jobs: CleanerJobSummary[]; payments: { paidDate: string; amount: number; method: string | null }[] };

/** "2:05 PM" from an ISO timestamp, in the business's time zone. */
export const clockTime = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? "" : new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }).format(d); };
/** "1 hr 25 min" between two ISO timestamps. */
export function elapsed(from: string, to: string) {
  return duration(Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60000)));
}
/** "1 hr 25 min" for a number of minutes. */
export const duration = (mins: number) => mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} hr${mins % 60 ? ` ${mins % 60} min` : ""}`;
/** Longer than this between Start and Finish means someone forgot to tap Finish, so it isn't counted. */
export const MAX_TRACKED_MINUTES = 16 * 60;
/** Minutes on site for a finished job, or null when it wasn't timed (or the time can't be right). */
export function minutesOnSite(j: { startedAt: string | null; completedAt: string | null }): number | null {
  if (!j.startedAt || !j.completedAt) return null;
  const mins = Math.round((Date.parse(j.completedAt) - Date.parse(j.startedAt)) / 60000);
  return mins >= 0 && mins <= MAX_TRACKED_MINUTES ? mins : null;
}

const JOB_TYPES: Record<string, string> = {
  turnover: "Turnover", deep_clean: "Deep clean", inspection: "Inspection", one_time: "One-time clean", recurring: "Recurring clean", custom: "Clean",
};
export const jobTypeLabel = (t: string) => JOB_TYPES[t] ?? "Clean";

/** "14:30" → "2:30 PM". Leaves anything unexpected as typed. */
export function formatTime(value: string | null | undefined): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(value ?? "");
  if (!m) return value ?? "";
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "AM" : "PM"}`;
}

/** "Mon, Oct 21" for a YYYY-MM-DD business date. */
export function formatDay(day: string): string {
  const d = new Date(`${day}T12:00:00`);
  if (Number.isNaN(d.getTime())) return "No date";
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric" }).format(d);
}

export const addressLine = (p: CleanerAddress) => [p.addressLine1, p.addressLine2, `${p.city}, ${p.state} ${p.zip}`].filter(Boolean).join(", ");
export const mapsUrl = (p: CleanerAddress) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressLine(p))}`;

export function bedsLine(beds: CleanerJob["property"]["beds"]): string {
  const names: [keyof typeof beds, string][] = [["king", "King"], ["queen", "Queen"], ["full", "Full"], ["twin", "Twin"], ["bunk", "Bunk"], ["sofa", "Sofa bed"]];
  return names.filter(([k]) => beds[k] > 0).map(([k, label]) => `${beds[k]} ${label}`).join(" · ");
}

export function bathsLine(p: CleanerJob["property"]): string {
  if (p.fullBathrooms == null && p.halfBathrooms == null) return `${p.bathrooms} bath`;
  const parts = [p.fullBathrooms ? `${p.fullBathrooms} full` : "", p.halfBathrooms ? `${p.halfBathrooms} half` : ""].filter(Boolean);
  return parts.length ? `${parts.join(" + ")} bath` : "No baths";
}
