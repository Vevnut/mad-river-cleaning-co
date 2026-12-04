import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "wouter";
import { CheckCircle2, ChevronLeft, ChevronRight, Clock, History, ListChecks, MapPin, Navigation, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { StatusBadge } from "@/components/status-badge";
import { InstallHint } from "@/components/install-hint";
import { formatMoney } from "@/lib/format";
import { type CleanerJobSummary, type CleanerMe, LIVE, formatDay, formatTime, jobTypeLabel, mapsUrl } from "@/lib/cleaner";

const open = (j: CleanerJobSummary) => j.status === "scheduled" || j.status === "in_progress";

// Business dates are YYYY-MM-DD strings; do the date math at noon UTC so no time zone can shift a day.
const shift = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay(); // 0 = Sunday
const mondayOf = (day: string) => shift(day, -((weekday(day) + 6) % 7));
const PAST_DAYS = 14, AHEAD_DAYS = 60; // the window /api/cleaner/jobs returns

/**
 * A Monday-to-Sunday strip of the cleaner's jobs: dots for each job (filled = still to do,
 * green = done), tap a day to list its jobs, arrows for other weeks. Opens on today.
 */
function WeekView({ jobs, today }: { jobs: CleanerJobSummary[]; today: string }) {
  const [selected, setSelected] = useState(today);
  const [monday, setMonday] = useState(() => mondayOf(today));
  const days = Array.from({ length: 7 }, (_, i) => shift(monday, i));
  const byDay = useMemo(() => {
    const m = new Map<string, CleanerJobSummary[]>();
    for (const j of jobs) m.set(j.scheduledDate, [...(m.get(j.scheduledDate) ?? []), j]);
    return m;
  }, [jobs]);
  const first = mondayOf(shift(today, -PAST_DAYS)), last = mondayOf(shift(today, AHEAD_DAYS));
  const go = (weeks: number) => {
    const m = shift(monday, weeks * 7);
    setMonday(m);
    // Land on today in this week, else its first day with work, else Monday.
    const inWeek = Array.from({ length: 7 }, (_, i) => shift(m, i));
    setSelected(inWeek.includes(today) ? today : inWeek.find(d => byDay.get(d)?.length) ?? m);
  };
  const weekCount = days.reduce((n, d) => n + (byDay.get(d)?.filter(open).length ?? 0), 0);
  const list = byDay.get(selected) ?? [];
  const label = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });

  return (
    <section className="space-y-3" data-testid="cleaner-week">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="icon" className="h-9 w-9" disabled={monday <= first} onClick={() => go(-1)} aria-label="Previous week" data-testid="button-week-prev"><ChevronLeft className="h-4 w-4" /></Button>
        <div className="text-center">
          <p className="text-sm font-semibold">{monday === mondayOf(today) ? "This week" : `Week of ${label(monday)}`}</p>
          <p className="text-xs text-muted-foreground">{label(days[0])} – {label(days[6])} · {weekCount ? `${weekCount} job${weekCount === 1 ? "" : "s"} to do` : "nothing to do"}</p>
        </div>
        <Button variant="ghost" size="icon" className="h-9 w-9" disabled={monday >= last} onClick={() => go(1)} aria-label="Next week" data-testid="button-week-next"><ChevronRight className="h-4 w-4" /></Button>
      </div>

      <div className="grid grid-cols-7 gap-1" role="tablist" aria-label="Days this week">
        {days.map(d => {
          const dayJobs = byDay.get(d) ?? [];
          const isSel = d === selected, isToday = d === today;
          return (
            <button key={d} role="tab" aria-selected={isSel} onClick={() => setSelected(d)} data-testid={`button-week-day-${d}`}
              aria-label={`${formatDay(d)}, ${dayJobs.length} job${dayJobs.length === 1 ? "" : "s"}`}
              className={`flex min-h-[4.25rem] flex-col items-center justify-start gap-1 rounded-lg border py-2 transition-colors ${isSel ? "border-primary bg-primary text-primary-foreground" : isToday ? "border-primary/60 bg-primary/10" : "border-border bg-card hover:bg-accent"} ${d < today && !isSel ? "opacity-60" : ""}`}>
              <span className={`text-[10px] font-medium uppercase tracking-wide ${isSel ? "text-primary-foreground/80" : "text-muted-foreground"}`}>
                {new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" }).slice(0, 2)}
              </span>
              <span className="text-base font-semibold leading-none">{Number(d.slice(8))}</span>
              <span className="flex h-2 items-center gap-0.5" aria-hidden>
                {dayJobs.slice(0, 3).map(j => <span key={j.id} className={`h-1.5 w-1.5 rounded-full ${open(j) ? (isSel ? "bg-primary-foreground" : "bg-primary") : (isSel ? "bg-primary-foreground/45" : "bg-status-completed")}`} />)}
                {dayJobs.length > 3 && <span className={`text-[9px] font-bold leading-none ${isSel ? "" : "text-primary"}`}>+</span>}
              </span>
            </button>
          );
        })}
      </div>

      <div className="space-y-2" role="tabpanel">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {selected === today ? "Today" : formatDay(selected)}{list.length > 0 && ` · ${list.length} job${list.length === 1 ? "" : "s"}`}
        </h2>
        {list.length ? list.map(j => <JobCard key={j.id} job={j} />)
          : <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">No jobs {selected === today ? "today" : "this day"}.</p>}
      </div>
    </section>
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

/** The one job to do next, big enough to read in a hurry, with directions one tap away. */
function NextUp({ job, today }: { job: CleanerJobSummary; today: string }) {
  return (
    <Card className="border-primary/40 shadow-sm" data-testid={`card-next-job-${job.id}`}>
      <CardContent className="space-y-3 p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary">
          Next up · {job.scheduledDate === today ? "Today" : formatDay(job.scheduledDate)}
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
  return (
    <Link href={`/job/${job.id}`}>
      <Card className="hover-elevate cursor-pointer active:scale-[0.99]" data-testid={`card-cleaner-job-${job.id}`}>
        <CardContent className="flex min-h-[4.5rem] items-center gap-3 p-4">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <span className="font-medium text-foreground">{formatDay(job.scheduledDate)}</span>
              <span className="inline-flex items-center gap-1"><Clock className="h-3.5 w-3.5" />{formatTime(job.scheduledTime)}</span>
              <StatusBadge status={job.status} />
            </div>
            <p className="truncate text-base font-semibold">{job.property.name}</p>
            <p className="flex items-center gap-1 truncate text-sm text-muted-foreground">
              <MapPin className="h-3.5 w-3.5 shrink-0" />{job.property.addressLine1}, {job.property.city}
            </p>
            <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
              <span>{jobTypeLabel(job.jobType)}</span><Progress job={job} />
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
  const jobs = data?.jobs ?? [], today = data?.today ?? "";
  const next = jobs.find(j => j.scheduledDate >= today && open(j));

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

      {isLoading ? (
        <div className="space-y-2">{[0, 1, 2].map(i => <Skeleton key={i} className="h-24 w-full" />)}</div>
      ) : (
        <>
          {next ? <NextUp job={next} today={today} /> : (
            <Card><CardContent className="p-4 text-sm text-muted-foreground">You're all caught up. New jobs show here as soon as the office assigns them.</CardContent></Card>
          )}
          {today && <WeekView jobs={jobs} today={today} />}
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

      <Link href="/history"><Button variant="outline" className="h-11 w-full gap-1.5" data-testid="link-cleaner-history"><History className="h-4 w-4" /> {me?.pay ? "Past jobs & pay" : "Past jobs"}</Button></Link>
    </div>
  );
}
