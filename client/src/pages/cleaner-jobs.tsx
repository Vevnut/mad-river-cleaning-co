import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { CalendarDays, CalendarOff, CheckCircle2, ChevronLeft, ChevronRight, Clock, History, List, ListChecks, MapPin, MessageSquare, Navigation, RefreshCw, Timer } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/status-badge";
import { InstallHint } from "@/components/install-hint";
import { formatMoney } from "@/lib/format";
import { type CleanerJobSummary, type CleanerMe, type CleanerTimeOff, LIVE, duration, formatDay, formatTime, jobTypeLabel, mapsUrl, minutesOnSite } from "@/lib/cleaner";

const open = (j: CleanerJobSummary) => j.status === "scheduled" || j.status === "in_progress";
const finished = (j: CleanerJobSummary) => j.status === "completed" || j.status === "invoiced";

// Business dates are YYYY-MM-DD strings; do the date math at noon UTC so no time zone can shift a day.
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
const mondayOf = (day: string) => shift(day, -((weekday(day) + 6) % 7));
const monthOf = (day: string) => `${day.slice(0, 7)}-01`;
const addMonths = (first: string, n: number) => {
  const d = new Date(`${first}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n, 1);
  return d.toISOString().slice(0, 10);
};
const PAST_DAYS = 14, AHEAD_DAYS = 60; // the window /api/cleaner/jobs returns
const short = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** Every day covered by the cleaner's time off, for marking the calendar. */
function offDaysOf(list: CleanerTimeOff[]) {
  const s = new Set<string>();
  for (const t of list) for (let d = t.startDate; d <= t.endDate && s.size < 2000; d = shift(d, 1)) s.add(d);
  return s;
}

/** One day square: date, dots for jobs (filled = to do, green = done), "Off" on time off. */
function DayCell({ d, jobs, selected, today, off, dim, onPick, tall }: {
  d: string; jobs: CleanerJobSummary[]; selected: boolean; today: string; off: boolean; dim?: boolean; onPick: () => void; tall?: boolean;
}) {
  const isToday = d === today;
  return (
    <button role="tab" aria-selected={selected} onClick={onPick} data-testid={`button-cal-day-${d}`}
      aria-label={`${formatDay(d)}, ${jobs.length} job${jobs.length === 1 ? "" : "s"}${off ? ", time off" : ""}`}
      className={`flex ${tall ? "min-h-[4.25rem]" : "min-h-[3.25rem]"} flex-col items-center justify-start gap-1 rounded-lg border py-1.5 transition-colors
        ${selected ? "border-primary bg-primary text-primary-foreground" : isToday ? "border-primary/60 bg-primary/10" : off ? "border-dashed border-muted-foreground/40 bg-muted/60" : "border-border bg-card hover:bg-accent"}
        ${(d < today || dim) && !selected ? "opacity-60" : ""}`}>
      {tall && <span className={`text-[10px] font-medium uppercase tracking-wide ${selected ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
        {WEEKDAYS[(weekday(d) + 6) % 7]}
      </span>}
      <span className="text-base font-semibold leading-none">{Number(d.slice(8))}</span>
      {off && !jobs.length
        ? <span className={`text-[9px] font-semibold uppercase leading-none ${selected ? "" : "text-muted-foreground"}`}>Off</span>
        : <span className="flex h-2 items-center gap-0.5" aria-hidden>
            {jobs.slice(0, 3).map(j => <span key={j.id} className={`h-1.5 w-1.5 rounded-full ${open(j) ? (selected ? "bg-primary-foreground" : "bg-primary") : (selected ? "bg-primary-foreground/45" : "bg-status-completed")}`} />)}
            {jobs.length > 3 && <span className={`text-[9px] font-bold leading-none ${selected ? "" : "text-primary"}`}>+</span>}
          </span>}
    </button>
  );
}

/**
 * The cleaner's calendar: a Monday-to-Sunday strip or a whole month. Tap a day to list its jobs;
 * arrows move a week or a month. Days off are marked. Opens on today.
 */
function CalendarView({ jobs, today, offDays }: { jobs: CleanerJobSummary[]; today: string; offDays: Set<string> }) {
  const [mode, setMode] = useState<"week" | "month">(() => (localStorage.getItem("mrcc.crew.calendar") === "month" ? "month" : "week"));
  // "dots": the day squares; "list": every day's jobs by property name. Remembered on this phone.
  const [show, setShowState] = useState<"dots" | "list">(() => (localStorage.getItem("mrcc.crew.calendarShow") === "list" ? "list" : "dots"));
  const setShow = (v: "dots" | "list") => { setShowState(v); localStorage.setItem("mrcc.crew.calendarShow", v); };
  const [selected, setSelected] = useState(today);
  const [monday, setMonday] = useState(() => mondayOf(today));
  const [month, setMonth] = useState(() => monthOf(today));
  const byDay = useMemo(() => {
    const m = new Map<string, CleanerJobSummary[]>();
    for (const j of jobs) m.set(j.scheduledDate, [...(m.get(j.scheduledDate) ?? []), j]);
    return m;
  }, [jobs]);
  const firstDay = shift(today, -PAST_DAYS), lastDay = shift(today, AHEAD_DAYS);
  const switchMode = (m: "week" | "month") => {
    setMode(m);
    localStorage.setItem("mrcc.crew.calendar", m);
    // Keep the selected day in view.
    if (m === "week") setMonday(mondayOf(selected)); else setMonth(monthOf(selected));
  };
  const landOn = (inView: string[]) => setSelected(inView.includes(today) ? today : inView.find(d => byDay.get(d)?.length) ?? inView[0]);

  // Week
  const weekDays = Array.from({ length: 7 }, (_, i) => shift(monday, i));
  const goWeek = (n: number) => { const m = shift(monday, n * 7); setMonday(m); landOn(Array.from({ length: 7 }, (_, i) => shift(m, i))); };
  // Month: whole weeks, Monday first, from the week holding the 1st to the week holding the last day.
  const monthEnd = shift(addMonths(month, 1), -1);
  const gridStart = mondayOf(month);
  const gridDays: string[] = [];
  for (let d = gridStart; d <= monthEnd || weekday(d) !== 1; d = shift(d, 1)) gridDays.push(d);
  const goMonth = (n: number) => { const m = addMonths(month, n); setMonth(m); const end = shift(addMonths(m, 1), -1); const days: string[] = []; for (let d = m; d <= end; d = shift(d, 1)) days.push(d); landOn(days); };

  const inView = mode === "week" ? weekDays : gridDays.filter(d => d.slice(0, 7) === month.slice(0, 7));
  const toDo = inView.reduce((n, d) => n + (byDay.get(d)?.filter(open).length ?? 0), 0);
  const list = byDay.get(selected) ?? [];
  const canBack = mode === "week" ? monday > mondayOf(firstDay) : month > monthOf(firstDay);
  const canNext = mode === "week" ? monday < mondayOf(lastDay) : month < monthOf(lastDay);
  const title = mode === "week"
    ? (monday === mondayOf(today) ? "This week" : `Week of ${short(monday)}`)
    : new Date(`${month}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
  const sub = `${mode === "week" ? `${short(weekDays[0])} – ${short(weekDays[6])} · ` : ""}${toDo ? `${toDo} job${toDo === 1 ? "" : "s"} to do` : "nothing to do"}`;

  return (
    <section className="space-y-3" data-testid="cleaner-week">
      <div className="flex items-center justify-center gap-2">
        <div className="grid w-40 grid-cols-2 rounded-lg border bg-muted p-0.5 text-sm" role="radiogroup" aria-label="Calendar view">
          {(["week", "month"] as const).map(m => (
            <button key={m} role="radio" aria-checked={mode === m} onClick={() => switchMode(m)} data-testid={`button-cal-${m}`}
              className={`rounded-md py-1.5 font-medium capitalize transition-colors ${mode === m ? "bg-background shadow-sm" : "text-muted-foreground"}`}>{m}</button>
          ))}
        </div>
        <Select value={show} onValueChange={v => setShow(v as "dots" | "list")}>
          <SelectTrigger className="h-9 w-[8.75rem] gap-1.5 text-sm" aria-label="Show as" data-testid="select-cal-show">
            {show === "list" ? <List className="h-4 w-4 shrink-0" /> : <CalendarDays className="h-4 w-4 shrink-0" />}
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="dots">Calendar</SelectItem>
            <SelectItem value="list">List</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="icon" className="h-9 w-9" disabled={!canBack} onClick={() => (mode === "week" ? goWeek(-1) : goMonth(-1))} aria-label={`Previous ${mode}`} data-testid="button-week-prev"><ChevronLeft className="h-4 w-4" /></Button>
        <div className="text-center">
          <p className="text-sm font-semibold">{title}</p>
          <p className="text-xs text-muted-foreground">{sub}</p>
        </div>
        <Button variant="ghost" size="icon" className="h-9 w-9" disabled={!canNext} onClick={() => (mode === "week" ? goWeek(1) : goMonth(1))} aria-label={`Next ${mode}`} data-testid="button-week-next"><ChevronRight className="h-4 w-4" /></Button>
      </div>

      {show === "list" ? <DayList days={inView} byDay={byDay} today={today} offDays={offDays} period={mode} /> : <>
      {mode === "week" ? (
        <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Days this week">
          {weekDays.map(d => <DayCell key={d} d={d} tall jobs={byDay.get(d) ?? []} selected={d === selected} today={today} off={offDays.has(d)} onPick={() => setSelected(d)} />)}
        </div>
      ) : (
        <div className="space-y-1" data-testid="cleaner-month">
          <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-medium uppercase tracking-wide text-muted-foreground">{WEEKDAYS.map(w => <span key={w}>{w}</span>)}</div>
          <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Days this month">
            {gridDays.map(d => d.slice(0, 7) === month.slice(0, 7)
              ? <DayCell key={d} d={d} jobs={byDay.get(d) ?? []} selected={d === selected} today={today} off={offDays.has(d)} onPick={() => setSelected(d)} dim={d < firstDay || d > lastDay} />
              : <span key={d} aria-hidden />)}
          </div>
          {(monthOf(firstDay) === month || monthOf(lastDay) === month) && <p className="text-center text-[11px] text-muted-foreground">Shows jobs from {short(firstDay)} to {short(lastDay)}. Older ones are under Past jobs.</p>}
        </div>
      )}

      <div className="space-y-2" role="tabpanel">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {selected === today ? "Today" : formatDay(selected)}{list.length > 0 && ` · ${list.length} job${list.length === 1 ? "" : "s"}`}
        </h2>
        {offDays.has(selected) && <p className="flex items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground"><CalendarOff className="h-4 w-4" />You marked this day off.{list.some(open) && " You still have a job here, so call the office."}</p>}
        {list.length ? list.map(j => <JobCard key={j.id} job={j} />)
          : <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">No jobs {selected === today ? "today" : "this day"}.</p>}
      </div>
      </>}
    </section>
  );
}

/** The week or month as a list: each day with jobs (or time off), its jobs by time and property. Tap one to open it. */
function DayList({ days, byDay, today, offDays, period }: {
  days: string[]; byDay: Map<string, CleanerJobSummary[]>; today: string; offDays: Set<string>; period: "week" | "month";
}) {
  const shown = days.filter(d => byDay.get(d)?.length || offDays.has(d));
  if (!shown.length) return <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground" data-testid="cleaner-cal-list">No jobs this {period}.</p>;
  return (
    <div className="space-y-3" data-testid="cleaner-cal-list">
      {shown.map(d => {
        const dayJobs = [...(byDay.get(d) ?? [])].sort((a, b) => a.scheduledTime.localeCompare(b.scheduledTime));
        return (
          <div key={d} className={d < today ? "opacity-70" : undefined}>
            <p className={`mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide ${d === today ? "text-primary" : "text-muted-foreground"}`}>
              {d === today ? `Today · ${formatDay(d)}` : formatDay(d)}
              {offDays.has(d) && <span className="rounded border border-dashed px-1 py-px text-[10px] text-muted-foreground">Off</span>}
            </p>
            {dayJobs.length ? (
              <div className="divide-y overflow-hidden rounded-lg border bg-card">
                {dayJobs.map(j => (
                  <Link key={j.id} href={`/job/${j.id}`}>
                    <div className="flex min-h-[3.25rem] cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent active:bg-accent" data-testid={`row-cal-list-${j.id}`}>
                      <span className="w-16 shrink-0 text-sm tabular-nums text-muted-foreground">{formatTime(j.scheduledTime)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-semibold">{j.property.name}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {j.property.city} · {jobTypeLabel(j.jobType)}
                          {j.status === "in_progress" && <span className="font-semibold text-status-in-progress"> · In progress</span>}
                        </span>
                      </span>
                      {finished(j) && <CheckCircle2 className="h-4 w-4 shrink-0 text-status-completed" aria-label="Done" />}
                      <Unread n={j.unreadMessages} />
                      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                    </div>
                  </Link>
                ))}
              </div>
            ) : <p className="rounded-lg border border-dashed px-3 py-2 text-sm text-muted-foreground">Day off, no jobs.</p>}
          </div>
        );
      })}
    </div>
  );
}

/** This week's or last week's finished work: jobs, time on site, and (subcontractors) pay. */
function HoursCard({ jobs, today, showPay }: { jobs: CleanerJobSummary[]; today: string; showPay: boolean }) {
  const [weeksBack, setWeeksBack] = useState(0);
  const start = shift(mondayOf(today), -7 * weeksBack), end = shift(start, 6);
  const done = jobs.filter(j => finished(j) && j.scheduledDate >= start && j.scheduledDate <= end);
  const timed = done.map(minutesOnSite).filter((m): m is number => m != null);
  const minutes = timed.reduce((a, b) => a + b, 0);
  const earned = done.reduce((a, j) => a + (j.pay ?? 0), 0);
  const untimed = done.length - timed.length;
  return (
    <Card data-testid="card-cleaner-hours">
      <CardContent className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold"><Timer className="h-4 w-4 text-primary" />{weeksBack ? "Last week" : "This week"} <span className="font-normal text-muted-foreground">· {short(start)} – {short(end)}</span></p>
          <Button variant="ghost" size="sm" className="h-8 text-xs" onClick={() => setWeeksBack(weeksBack ? 0 : 1)} data-testid="button-hours-toggle">{weeksBack ? "This week" : "Last week"}</Button>
        </div>
        <div className={`grid gap-2 text-center ${showPay ? "grid-cols-3" : "grid-cols-2"}`}>
          <div><p className="text-xs text-muted-foreground">Jobs done</p><p className="text-lg font-semibold" data-testid="text-hours-jobs">{done.length}</p></div>
          <div><p className="text-xs text-muted-foreground">Time on site</p><p className="text-lg font-semibold" data-testid="text-hours-time">{timed.length ? duration(minutes) : "—"}</p></div>
          {showPay && <div><p className="text-xs text-muted-foreground">Earned</p><p className="text-lg font-semibold" data-testid="text-hours-earned">{formatMoney(earned)}</p></div>}
        </div>
        {untimed > 0 && <p className="text-xs text-muted-foreground">{untimed} job{untimed === 1 ? " wasn't" : "s weren't"} timed. Tap Start job when you arrive and Finish job when you leave to track your time.</p>}
      </CardContent>
    </Card>
  );
}

function Progress({ job }: { job: CleanerJobSummary }) {
  if (!job.checklist.total) return null;
  const done = job.checklist.done === job.checklist.total;
  return (
    <span className="inline-flex items-center gap-1">
      {done ? <CheckCircle2 className="h-3.5 w-3.5" /> : <ListChecks className="h-3.5 w-3.5" />}
      {job.checklist.done}/{job.checklist.total} done
    </span>
  );
}

function Unread({ n }: { n: number }) {
  if (!n) return null;
  return <span className="inline-flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground" data-testid="badge-unread-message">
    <MessageSquare className="h-3 w-3" />{n === 1 ? "New message" : `${n} new messages`}
  </span>;
}

/** The one job to do next, big enough to read in a hurry, with directions one tap away. */
function NextUp({ job, today }: { job: CleanerJobSummary; today: string }) {
  return (
    <Card className="border-primary/40 shadow-sm" data-testid={`card-next-job-${job.id}`}>
      <CardContent className="space-y-3 p-4">
        <p className="flex flex-wrap items-center gap-2 text-xs font-semibold uppercase tracking-wide text-primary">
          Next up · {job.scheduledDate === today ? "Today" : formatDay(job.scheduledDate)} <Unread n={job.unreadMessages} />
        </p>
        <div>
          <p className="flex items-center gap-1.5 text-2xl font-semibold"><Clock className="h-5 w-5 text-muted-foreground" />{formatTime(job.scheduledTime)}</p>
          <p className="mt-1 text-lg font-semibold">{job.property.name}</p>
          <p className="text-sm text-muted-foreground">{job.property.addressLine1}, {job.property.city}</p>
          <p className="mt-1 flex flex-wrap gap-3 text-xs text-muted-foreground">
            <span>{jobTypeLabel(job.jobType)}</span><Progress job={job} />
            {job.pay != null && <span className="font-medium text-foreground">{formatMoney(job.pay)}</span>}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Button asChild variant="outline" className="h-11 gap-1.5">
            <a href={mapsUrl(job.property)} target="_blank" rel="noreferrer"><Navigation className="h-4 w-4" /> Directions</a>
          </Button>
          <Button asChild className="h-11"><Link href={`/job/${job.id}`}>Open job</Link></Button>
        </div>
      </CardContent>
    </Card>
  );
}

function JobCard({ job }: { job: CleanerJobSummary }) {
  const mins = minutesOnSite(job);
  return (
    <Link href={`/job/${job.id}`}>
      <Card className="hover-elevate cursor-pointer active:scale-[0.99]" data-testid={`card-cleaner-job-${job.id}`}>
        <CardContent className="flex min-h-[4.5rem] items-center gap-3 p-4">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{formatDay(job.scheduledDate)}</span>
              <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{formatTime(job.scheduledTime)}</span>
              <StatusBadge status={job.status} />
              <Unread n={job.unreadMessages} />
            </div>
            <p className="truncate text-base font-semibold">{job.property.name}</p>
            <p className="flex items-center gap-1 truncate text-sm text-muted-foreground">
              <MapPin className="h-3.5 w-3.5 shrink-0" />{job.property.addressLine1}, {job.property.city}
            </p>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span>{jobTypeLabel(job.jobType)}</span><Progress job={job} />
              {mins != null && <span className="inline-flex items-center gap-1"><Timer className="h-3.5 w-3.5" />{duration(mins)} on site</span>}
              {job.pay != null && <span className="font-medium text-foreground">{formatMoney(job.pay)}</span>}
            </div>
          </div>
          <ChevronRight className="h-5 w-5 shrink-0 text-muted-foreground" />
        </CardContent>
      </Card>
    </Link>
  );
}

export default function CleanerJobsPage() {
  const { data: me } = useQuery<CleanerMe>({ queryKey: ["/api/cleaner/me"], ...LIVE });
  const { data, isLoading, isFetching, refetch, dataUpdatedAt } = useQuery<{ today: string; jobs: CleanerJobSummary[] }>({ queryKey: ["/api/cleaner/jobs"], ...LIVE });
  const { data: timeOff = [] } = useQuery<CleanerTimeOff[]>({ queryKey: ["/api/cleaner/time-off"], staleTime: 60_000 });
  const offDays = useMemo(() => offDaysOf(timeOff), [timeOff]);
  const jobs = data?.jobs ?? [], today = data?.today ?? "";
  const next = jobs.find(j => j.scheduledDate >= today && open(j));
  const unread = jobs.filter(j => j.unreadMessages > 0 && j !== next);

  return (
    <div className="mx-auto max-w-2xl space-y-5 p-4">
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">{me ? `Hi, ${me.name.split(" ")[0]}` : "My jobs"}</h1>
          {today && <p className="text-sm text-muted-foreground">{formatDay(today)}</p>}
        </div>
        <Button variant="ghost" size="sm" className="gap-1.5 text-xs text-muted-foreground" onClick={() => refetch()} disabled={isFetching} data-testid="button-cleaner-refresh">
          <RefreshCw className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`} />
          {dataUpdatedAt ? `Updated ${new Date(dataUpdatedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}` : "Refresh"}
        </Button>
      </div>

      <InstallHint />

      {unread.length > 0 && <Card className="border-primary/40 bg-primary/5" data-testid="card-cleaner-unread">
        <CardContent className="space-y-1 p-3 text-sm">
          <p className="flex items-center gap-2 font-semibold"><MessageSquare className="h-4 w-4 text-primary" />The office replied</p>
          {unread.slice(0, 5).map(j => <Link key={j.id} href={`/job/${j.id}`} className="block text-primary underline-offset-2 hover:underline">{j.property.name} · {formatDay(j.scheduledDate)}</Link>)}
        </CardContent>
      </Card>}

      {isLoading ? (
        <div className="space-y-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-24 w-full" />)}</div>
      ) : (
        <>
          {next ? <NextUp job={next} today={today} /> : (
            <Card><CardContent className="p-4 text-sm text-muted-foreground">You're all caught up. New jobs show here as soon as the office assigns them.</CardContent></Card>
          )}
          {today && <CalendarView jobs={jobs} today={today} offDays={offDays} />}
          {today && <HoursCard jobs={jobs} today={today} showPay={!!me?.pay} />}
        </>
      )}

      {me?.pay && (
        <Card data-testid="card-cleaner-pay">
          <CardContent className="grid grid-cols-3 gap-2 p-4 text-center">
            <div><p className="text-xs text-muted-foreground">Owed to you</p><p className="text-lg font-semibold">{formatMoney(me.pay.owed)}</p></div>
            <div><p className="text-xs text-muted-foreground">Paid this year</p><p className="text-lg font-semibold">{formatMoney(me.pay.paidThisYear)}</p></div>
            <div><p className="text-xs text-muted-foreground">Upcoming jobs</p><p className="text-lg font-semibold">{me.pay.upcomingJobs}</p></div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Link href="/time-off"><Button variant="outline" className="h-11 w-full gap-1.5" data-testid="link-cleaner-time-off"><CalendarOff className="h-4 w-4" /> Time off{timeOff.length ? ` · ${timeOff.length}` : ""}</Button></Link>
        <Link href="/history"><Button variant="outline" className="h-11 w-full gap-1.5" data-testid="link-cleaner-history"><History className="h-4 w-4" /> {me?.pay ? "Past jobs & pay" : "Past jobs"}</Button></Link>
      </div>
    </div>
  );
}
