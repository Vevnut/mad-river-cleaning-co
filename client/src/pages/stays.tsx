import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { ChevronLeft, ChevronRight, Plus, BedDouble, AlertTriangle } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Stay, Property } from "@shared/schema";
import { Button } from "@/components/ui/button";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { isHexColor, textOn } from "@/lib/colors";
import { StayFormDialog, PLATFORMS, PLATFORM_LABELS } from "@/components/stays/stay-form-dialog";

type ViewMode = "week" | "month";
type Platform = (typeof PLATFORMS)[number];

const PLATFORM_STYLES: Record<Platform, string> = {
  airbnb: "bg-chart-4/15 text-chart-4 border-chart-4/40",
  vrbo: "bg-chart-1/15 text-chart-1 border-chart-1/40",
  booking_com: "bg-chart-2/15 text-chart-2 border-chart-2/40",
  direct: "bg-chart-5/15 text-chart-5 border-chart-5/40",
  other: "bg-chart-3/15 text-chart-3 border-chart-3/40",
};
const PLATFORM_DOT: Record<Platform, string> = {
  airbnb: "bg-chart-4",
  vrbo: "bg-chart-1",
  booking_com: "bg-chart-2",
  direct: "bg-chart-5",
  other: "bg-chart-3",
};

function isoDate(d: Date) {
  return d.toISOString().slice(0, 10);
}
function startOfWeek(d: Date) {
  const day = d.getDay();
  const diff = -day; // Sunday start, same as Scheduling
  const m = new Date(d);
  m.setDate(d.getDate() + diff);
  m.setHours(0, 0, 0, 0);
  return m;
}
function startOfMonth(d: Date) {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}
function addDays(d: Date, n: number) {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}
function diffDaysISO(aISO: string, bISO: string) {
  const a = new Date(aISO + "T00:00:00").getTime();
  const b = new Date(bISO + "T00:00:00").getTime();
  return Math.round((b - a) / 86400000);
}
function formatDateRange(checkIn: string, checkOut: string) {
  const fmt = (iso: string) =>
    new Date(iso + "T00:00:00").toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return `${fmt(checkIn)} \u2013 ${fmt(checkOut)}`;
}

const WEEK_COL_PX = 132;
const MONTH_COL_PX = 44;
const LABEL_COL_PX = 188;

interface Bar {
  stay: Stay;
  startCol: number; // 0-based, inclusive
  endCol: number; // 0-based, exclusive (nights model: checkout day itself is free)
  rawStart: number; // check-in day index relative to the window (may be < 0)
  rawEnd: number; // check-out day index relative to the window (may be > window)
  lane: number;
}

// With overlap shown, a stay runs from the middle of its check-in day to the middle of its
// check-out day, so back-to-back stays meet on the turnover day, where the cleaner token sits.
const CHECKIN_AT = 0.5;
const CHECKOUT_AT = 0.5;
const LANE_PX = 38;
const BAR_PX = 26;
const ROW_PAD = 10;
const TAG_PX = 26;
const BAR_GAP = 3; // px between back-to-back bars

type StayJob = { jobId: number; stayId: number; status: string; scheduledDate: string; scheduledTime: string; cleaner: string | null; color?: string | null };
/** "Ellen Marsh + Ben Sub (sub)" -> "EM+". First person's initials; "+" when there's more than one. */
function cleanerInitials(cleaner: string) {
  const people = cleaner.split(" + ").map(p => p.replace(/ \(sub\)$/, "").trim()).filter(Boolean);
  const first = (people[0] || "").split(/\s+/).filter(Boolean);
  const ini = ((first[0]?.[0] ?? "") + (first.length > 1 ? first[first.length - 1][0] : "")).toUpperCase();
  return ini + (people.length > 1 ? "+" : "");
}

/** Stays on the same property whose NIGHTS overlap (a real double-booking). */
export function doubleBookedIds(propertyStays: Stay[]): Set<number> {
  const ids = new Set<number>();
  const list = [...propertyStays].sort((a, b) => a.checkInDate.localeCompare(b.checkInDate));
  for (let i = 0; i < list.length; i++)
    for (let j = i + 1; j < list.length && list[j].checkInDate < list[i].checkOutDate; j++) {
      ids.add(list[i].id); ids.add(list[j].id);
    }
  return ids;
}
/** Check-out days that are also someone's check-in day (same-day turnovers). */
function turnoverDays(propertyStays: Stay[]): Set<string> {
  const ins = new Set(propertyStays.map((s) => s.checkInDate));
  return new Set(propertyStays.map((s) => s.checkOutDate).filter((d) => ins.has(d)));
}

// Greedy interval-lane assignment so overlapping stays on the same property
// stack into extra rows instead of colliding.
function layoutBars(propertyStays: Stay[], daysISO: string[]): { bars: Bar[]; laneCount: number } {
  const windowStart = daysISO[0];
  const windowLen = daysISO.length;
  const candidates = propertyStays
    .map((stay) => {
      const rawStart = diffDaysISO(windowStart, stay.checkInDate);
      const rawEnd = diffDaysISO(windowStart, stay.checkOutDate); // exclusive
      const startCol = Math.max(0, rawStart);
      const endCol = Math.min(windowLen, rawEnd);
      return { stay, startCol, endCol, rawStart, rawEnd };
    })
    .filter((c) => c.rawEnd >= 0 && c.rawStart < windowLen && c.rawEnd > c.rawStart)
    .sort((a, b) => a.startCol - b.startCol);

  const laneEnds: number[] = [];
  const bars: Bar[] = [];
  for (const c of candidates) {
    let lane = laneEnds.findIndex((end) => end <= c.startCol);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(0);
    }
    laneEnds[lane] = c.endCol;
    bars.push({ ...c, lane });
  }
  return { bars, laneCount: Math.max(1, laneEnds.length) };
}

export default function StaysPage() {
  const [view, setView] = useState<ViewMode>("month");
  const [anchor, setAnchor] = useState(() => new Date());
  const [propertyFilter, setPropertyFilter] = useState<string>("all");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [formOpen, setFormOpen] = useState(false);
  const [formDefaults, setFormDefaults] = useState<{ date?: string; propertyId?: number }>({});
  const [editingStay, setEditingStay] = useState<Stay | null>(null);
  const [showOverlap, setShowOverlap] = useState(true);
  const [openStayId, setOpenStayId] = useState<number | null>(null);

  const todayISO = isoDate(new Date());

  const { data: allProperties = [], isLoading: propertiesLoading } = useQuery<Property[]>({
    queryKey: ["/api/properties"],
  });
  // Each stay's cleaning job, for the cleaner tag on its check-out day.
  const { data: stayJobs = [] } = useQuery<StayJob[]>({ queryKey: ["/api/stay-jobs"], staleTime: 30_000, refetchOnWindowFocus: true });
  const jobByStay = useMemo(() => new Map(stayJobs.map(j => [j.stayId, j])), [stayJobs]);
  const { data: allStays = [], isLoading: staysLoading } = useQuery<Stay[]>({
    queryKey: ["/api/stays"],
  });

  const properties = useMemo(() => {
    let list = allProperties.filter((p) => p.active);
    if (propertyFilter !== "all") list = list.filter((p) => String(p.id) === propertyFilter);
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [allProperties, propertyFilter]);

  const filteredStays = useMemo(() => {
    return allStays.filter((s) => {
      if (s.status === "canceled") return false;
      if (platformFilter !== "all" && s.platform !== platformFilter) return false;
      return true;
    });
  }, [allStays, platformFilter]);

  const days = useMemo(() => {
    if (view === "week") {
      const start = startOfWeek(anchor);
      return Array.from({ length: 7 }, (_, i) => addDays(start, i));
    }
    const monthStart = startOfMonth(anchor);
    const daysInMonth = new Date(monthStart.getFullYear(), monthStart.getMonth() + 1, 0).getDate();
    return Array.from({ length: daysInMonth }, (_, i) => addDays(monthStart, i));
  }, [view, anchor]);

  const daysISO = useMemo(() => days.map(isoDate), [days]);
  const colPx = view === "week" ? WEEK_COL_PX : MONTH_COL_PX;

  const staysByProperty = useMemo(() => {
    const map = new Map<number, Stay[]>();
    for (const s of filteredStays) {
      if (!map.has(s.propertyId)) map.set(s.propertyId, []);
      map.get(s.propertyId)!.push(s);
    }
    return map;
  }, [filteredStays]);

  const navigate = (dir: -1 | 1) => {
    setAnchor((prev) => (view === "week" ? addDays(prev, dir * 7) : (() => {
      const d = new Date(prev);
      d.setMonth(d.getMonth() + dir);
      return d;
    })()));
  };

  const rangeLabel = useMemo(() => {
    if (view === "week") {
      const start = startOfWeek(anchor);
      const end = addDays(start, 6);
      return `${start.toLocaleDateString(undefined, { month: "short", day: "numeric" })} \u2013 ${end.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
    }
    return anchor.toLocaleDateString(undefined, { month: "long", year: "numeric" });
  }, [view, anchor]);

  const openNewStay = (propertyId?: number, date?: string) => {
    setEditingStay(null);
    setFormDefaults({ propertyId, date: date ?? todayISO });
    setFormOpen(true);
  };
  const openEditStay = (stay: Stay) => {
    setEditingStay(stay);
    setFormDefaults({});
    setFormOpen(true);
  };

  const isLoading = propertiesLoading || staysLoading;
  const gridWidth = daysISO.length * colPx;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold" data-testid="text-page-title">Stays</h1>
          <p className="text-sm text-muted-foreground">Guest bookings across every rental, at a glance.</p>
        </div>
        <Button size="sm" className="gap-1.5" onClick={() => openNewStay()} data-testid="button-new-stay">
          <Plus className="h-3.5 w-3.5" /> New Stay
        </Button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <Select value={propertyFilter} onValueChange={setPropertyFilter}>
          <SelectTrigger className="w-[200px] h-9" data-testid="select-filter-stay-property">
            <SelectValue placeholder="All Properties" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Properties</SelectItem>
            {allProperties.map((p) => (
              <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={platformFilter} onValueChange={setPlatformFilter}>
          <SelectTrigger className="w-[160px] h-9" data-testid="select-filter-stay-platform">
            <SelectValue placeholder="All Platforms" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Platforms</SelectItem>
            {PLATFORMS.map((p) => (
              <SelectItem key={p} value={p}>{PLATFORM_LABELS[p]}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer" title="Show check-out days, so same-day turnovers overlap">
          <Switch checked={showOverlap} onCheckedChange={setShowOverlap} data-testid="switch-show-overlap" />
          Show overlap
        </label>

        {/* Legend */}
        <div className="ml-auto flex flex-wrap items-center gap-3">
          {PLATFORMS.map((p) => (
            <div key={p} className="flex items-center gap-1.5">
              <span className={`h-2 w-2 rounded-full ${PLATFORM_DOT[p]}`} aria-hidden />
              <span className="text-xs text-muted-foreground">{PLATFORM_LABELS[p]}</span>
            </div>
          ))}
          <div className="flex items-center gap-1.5">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary text-[8px] font-bold text-primary-foreground" aria-hidden>EM</span>
            <span className="text-xs text-muted-foreground">Cleaner</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="flex h-5 w-5 items-center justify-center rounded-full bg-status-partial text-[10px] font-bold text-white" aria-hidden>?</span>
            <span className="text-xs text-muted-foreground">Needs a cleaner</span>
          </div>
          {showOverlap && (
            <>
              <div className="flex items-center gap-1.5">
                <span className="h-2.5 w-4 rounded-sm ring-2 ring-destructive" aria-hidden />
                <span className="text-xs text-muted-foreground">Double-booked</span>
              </div>
            </>
          )}
        </div>
      </div>

      {/* View toggle + nav */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => navigate(-1)} data-testid="button-nav-prev">
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <Button size="sm" variant="outline" className="h-8" onClick={() => setAnchor(new Date())} data-testid="button-nav-today">
            Today
          </Button>
          <Button size="icon" variant="outline" className="h-8 w-8" onClick={() => navigate(1)} data-testid="button-nav-next">
            <ChevronRight className="h-4 w-4" />
          </Button>
          <p className="text-sm font-medium tabular-nums pl-1" data-testid="text-range-label">{rangeLabel}</p>
        </div>
        <div className="flex rounded-md border overflow-hidden h-8">
          {(["week", "month"] as ViewMode[]).map((v) => (
            <button
              key={v}
              onClick={() => setView(v)}
              className={`px-3 text-xs font-medium capitalize transition-colors ${
                view === v ? "bg-primary text-primary-foreground" : "bg-background hover:bg-accent"
              }`}
              data-testid={`button-view-${v}`}
            >
              {v}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-64 w-full" />
        </div>
      ) : properties.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-16 text-center" data-testid="empty-stays-view">
          <BedDouble className="h-8 w-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">No active properties to show.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <div style={{ minWidth: LABEL_COL_PX + gridWidth }}>
            {/* Header row: day labels */}
            <div className="flex border-b bg-muted/40">
              <div
                className="shrink-0 flex items-center px-3 py-2 sticky left-0 z-10 bg-muted/40 border-r"
                style={{ width: LABEL_COL_PX }}
              >
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Property</span>
              </div>
              <div className="grid" style={{ gridTemplateColumns: `repeat(${daysISO.length}, ${colPx}px)`, width: gridWidth }}>
                {days.map((d, i) => {
                  const iso = daysISO[i];
                  const isToday = iso === todayISO;
                  const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                  return (
                    <div
                      key={iso}
                      className={`flex flex-col items-center justify-center py-2 border-r border-border/60 ${isToday ? "bg-primary/10" : isWeekend ? "bg-muted/30" : ""}`}
                      data-testid={`col-stays-day-${iso}`}
                    >
                      <span className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                        {d.toLocaleDateString(undefined, { weekday: "short" })}
                      </span>
                      <span className={`text-xs font-semibold ${isToday ? "text-primary" : ""}`}>
                        {view === "week" ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : d.getDate()}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Property rows */}
            {properties.map((property) => {
              const propertyStays = staysByProperty.get(property.id) ?? [];
              const { bars, laneCount } = layoutBars(propertyStays, daysISO);
              const rowHeight = laneCount * LANE_PX + ROW_PAD * 2;
              const conflicts = doubleBookedIds(propertyStays);
              const turnovers = showOverlap ? turnoverDays(propertyStays) : new Set<string>();
              const visibleConflicts = bars.filter((b) => conflicts.has(b.stay.id)).length;

              return (
                <div key={property.id} className="flex border-b border-border/50 last:border-b-0 group" data-testid={`row-stays-property-${property.id}`}>
                  <div
                    className="shrink-0 flex items-center justify-between gap-1.5 px-3 py-2 sticky left-0 z-10 bg-card border-r"
                    style={{ width: LABEL_COL_PX, minHeight: rowHeight }}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium" data-testid={`text-stays-property-name-${property.id}`}>{property.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">{property.city}, {property.state}</p>
                      {visibleConflicts > 0 && (
                        <p className="flex items-center gap-1 text-[11px] font-medium text-destructive" data-testid={`text-double-booked-${property.id}`}>
                          <AlertTriangle className="h-3 w-3" /> Double-booked
                        </p>
                      )}
                    </div>
                    <button
                      onClick={() => openNewStay(property.id)}
                      className="shrink-0 rounded-md p-1 text-muted-foreground/50 opacity-0 transition-opacity hover:text-muted-foreground group-hover:opacity-100"
                      data-testid={`button-add-stay-${property.id}`}
                      title="Add a stay"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="relative" style={{ width: gridWidth, minHeight: rowHeight }}>
                    {/* Background day columns */}
                    <div
                      className="absolute inset-0 grid"
                      style={{ gridTemplateColumns: `repeat(${daysISO.length}, ${colPx}px)` }}
                      aria-hidden
                    >
                      {days.map((d, i) => {
                        const iso = daysISO[i];
                        const isToday = iso === todayISO;
                        const isWeekend = d.getDay() === 0 || d.getDay() === 6;
                        return (
                          <div
                            key={iso}
                            className={`border-r border-border/25 ${isToday ? "bg-primary/[0.06]" : ""}`}
                            data-weekend={isWeekend || undefined}
                            data-turnover={turnovers.has(iso) || undefined}
                          />
                        );
                      })}
                    </div>

                    {/* Booking bars */}
                    <div className="relative" style={{ height: rowHeight }}>
                      {bars.map(({ stay, startCol, endCol, rawStart, rawEnd, lane }) => {
                        const platform = stay.platform as Platform;
                        const nights = diffDaysISO(stay.checkInDate, stay.checkOutDate);
                        const conflict = conflicts.has(stay.id);
                        // Overlap view: check-in afternoon → check-out morning. Otherwise: nights only.
                        const left = showOverlap ? Math.max(0, (rawStart + CHECKIN_AT) * colPx + (rawStart + CHECKIN_AT > 0 ? BAR_GAP : 0)) : startCol * colPx + (rawStart >= 0 ? BAR_GAP : 0);
                        const right = showOverlap ? Math.min(gridWidth, (rawEnd + CHECKOUT_AT) * colPx - BAR_GAP) : endCol * colPx - (rawEnd <= daysISO.length ? BAR_GAP : 0);
                        const barTop = ROW_PAD + lane * LANE_PX + (LANE_PX - BAR_PX) / 2;
                        if (right - left < 6) return null;
                        const clippedLeft = showOverlap ? rawStart + CHECKIN_AT < 0 : rawStart < 0;
                        const clippedRight = showOverlap ? (rawEnd + CHECKOUT_AT) * colPx > gridWidth : rawEnd > daysISO.length;
                        const job = jobByStay.get(stay.id);
                        // The token sits in the middle of the check-out day, inside the visible window.
                        const tagCenter = (rawEnd + 0.5) * colPx;
                        const showTag = !!job && job.status !== "canceled" && rawEnd >= 0 && rawEnd < daysISO.length;
                        const done = job?.status === "completed" || job?.status === "invoiced";
                        const tint = job?.cleaner && !done && isHexColor(job.color) ? job.color : null;
                        const tagDay = job ? new Date(`${job.scheduledDate}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" }) : "";
                        return (
                          <Fragment key={stay.id}>
                          <Popover open={openStayId === stay.id} onOpenChange={o => setOpenStayId(o ? stay.id : null)}>
                          <PopoverTrigger asChild>
                          <button
                            className={`absolute flex items-center gap-1.5 overflow-hidden border px-2 text-left text-[11px] font-medium leading-none hover-elevate hover:z-30 shadow-sm ${PLATFORM_STYLES[platform]} ${stay.status === "tentative" ? "border-dashed opacity-80" : ""} ${conflict ? "ring-2 ring-destructive z-20" : "z-10"} ${clippedLeft ? "rounded-l-none border-l-0" : "rounded-l-full"} ${clippedRight ? "rounded-r-none border-r-0" : "rounded-r-full"}`}
                            style={{ position: "absolute", left, width: right - left, top: barTop, height: BAR_PX }}
                            data-testid={`bar-stay-${stay.id}`}
                            title={`${stay.guestName} \u2022 ${formatDateRange(stay.checkInDate, stay.checkOutDate)}${stay.checkOutTime ? ` (out ${stay.checkOutTime})` : ""} \u2022 ${nights} night${nights === 1 ? "" : "s"} \u2022 ${PLATFORM_LABELS[platform]}${conflict ? " \u2022 DOUBLE-BOOKED" : ""}`}
                          >
                            {conflict ? <AlertTriangle className="h-3 w-3 shrink-0 text-destructive" aria-hidden /> : <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${PLATFORM_DOT[platform]}`} aria-hidden />}
                            <span className="truncate">{stay.guestName}</span>
                          </button>
                          </PopoverTrigger>
                          {/* Click a stay: its cleaning job and the stay, one tap each. */}
                          <PopoverContent className="w-72 space-y-3 p-3 text-sm" align="start" data-testid={`popover-stay-${stay.id}`}>
                            <div>
                              <p className="font-semibold">{stay.guestName}</p>
                              <p className="text-xs text-muted-foreground">{formatDateRange(stay.checkInDate, stay.checkOutDate)}{stay.checkInTime ? ` · Early in ${stay.checkInTime}` : ""}{stay.checkOutTime ? ` · Out ${stay.checkOutTime}` : ""} · {nights} night{nights === 1 ? "" : "s"} · {PLATFORM_LABELS[platform]}{stay.status === "tentative" ? " · Tentative" : ""}</p>
                              {conflict && <p className="mt-1 text-xs font-medium text-destructive">Double-booked with another stay</p>}
                            </div>
                            {job ? <div className="rounded-md border bg-muted/40 p-2">
                              <p className="text-xs text-muted-foreground">Cleaning · {tagDay} at {job.scheduledTime}</p>
                              <p className={job.status === "canceled" ? "text-muted-foreground" : job.cleaner ? "font-medium" : "font-medium text-status-partial"}>
                                {job.status === "canceled" ? "Canceled" : job.cleaner ?? "No cleaner assigned"}{job.status === "completed" || job.status === "invoiced" ? " · Done" : ""}
                              </p>
                            </div> : <p className="text-xs text-muted-foreground">No cleaning job yet.</p>}
                            <div className="flex gap-2">
                              {job && <Button asChild size="sm" className="flex-1"><Link href={`/jobs/${job.jobId}`} data-testid={`button-open-stay-job-${stay.id}`}>{!job.cleaner && job.status !== "canceled" ? "Assign cleaner" : "Open job"}</Link></Button>}
                              <Button size="sm" variant="outline" className="flex-1" onClick={() => { setOpenStayId(null); openEditStay(stay); }} data-testid={`button-edit-stay-${stay.id}`}>Edit stay</Button>
                            </div>
                          </PopoverContent>
                          </Popover>
                          {showTag && job && (
                            <div aria-hidden className={`absolute inset-y-0 z-0 ${tint ? "" : job.cleaner ? (done ? "bg-status-completed/10" : "bg-primary/10") : "bg-status-partial/15"}`}
                              style={{ left: rawEnd * colPx, width: colPx, ...(tint && { backgroundColor: `${tint}1f` }) }} />
                          )}
                          {showTag && job && (
                            <Link
                              href={`/jobs/${job.jobId}`}
                              className={`absolute z-40 flex items-center justify-center rounded-full text-[11px] font-bold leading-none shadow-md ring-[3px] ring-background hover:scale-110 transition-transform ${tint ? "" : job.cleaner ? (done ? "bg-status-completed text-white" : "bg-primary text-primary-foreground") : "bg-status-partial text-white"}`}
                              style={{ left: tagCenter - TAG_PX / 2, top: barTop + (BAR_PX - TAG_PX) / 2, width: TAG_PX, height: TAG_PX, ...(tint && { backgroundColor: tint, color: textOn(tint) }) }}
                              title={job.cleaner ? `Cleaning ${tagDay} at ${job.scheduledTime}: ${job.cleaner}${done ? " (done)" : ""}` : `Cleaning ${tagDay}: no cleaner assigned. Click to assign one.`}
                              aria-label={job.cleaner ? `Cleaning job, ${job.cleaner}` : "Cleaning job, no cleaner assigned"}
                              data-testid={`tag-stay-cleaner-${stay.id}`}
                            >
                              {job.cleaner ? cleanerInitials(job.cleaner) : "?"}
                            </Link>
                          )}
                          </Fragment>
                        );
                      })}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <StayFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        initialDate={formDefaults.date}
        initialPropertyId={formDefaults.propertyId}
        editStay={editingStay}
      />
    </div>
  );
}
