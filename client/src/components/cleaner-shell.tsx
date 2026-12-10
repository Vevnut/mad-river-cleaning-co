import { Switch, Route, Redirect, useLocation } from "wouter";
import { useQuery } from "@tanstack/react-query";
import { CalendarOff, Check, History, LogOut, Menu, Moon, Phone, Smartphone, Sun } from "lucide-react";
import { signOut } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useTheme, type ThemePreference } from "@/components/theme-provider";

// Dark mode for the cleaner app: saved on the phone, or follow the phone's own setting.
const THEMES: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
  { value: "light", label: "Light", icon: Sun },
  { value: "dark", label: "Dark", icon: Moon },
  { value: "system", label: "Match phone", icon: Smartphone },
];
import { MadRiverMark } from "@/components/logo";
import { type CleanerMe, type CleanerTimeOff, dial } from "@/lib/cleaner";
import CleanerJobsPage from "@/pages/cleaner-jobs";
import CleanerJobPage from "@/pages/cleaner-job";
import CleanerHistoryPage from "@/pages/cleaner-history";
import CleanerTimeOffPage from "@/pages/cleaner-time-off";

/** The whole app for a cleaner login: their jobs, nothing else. Phone-first. */
export function CleanerShell({ email }: { email: string }) {
  const { data: me } = useQuery<CleanerMe>({ queryKey: ["/api/cleaner/me"] });
  const { data: timeOff = [] } = useQuery<CleanerTimeOff[]>({ queryKey: ["/api/cleaner/time-off"], staleTime: 60_000 });
  const [, navigate] = useLocation();
  const { preference, setPreference } = useTheme();
  const phone = me?.office.phone;
  return (
    // The office layout locks page scrolling (html/body overflow:hidden), so the cleaner app scrolls in its own box.
    <div className="h-[100dvh] overflow-y-auto overscroll-contain bg-muted/30" data-testid="cleaner-scroll">
      <header className="sticky top-0 z-10 flex items-center gap-3 border-b bg-background/95 px-4 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] backdrop-blur">
        <button type="button" onClick={() => navigate("/")} className="flex min-w-0 flex-1 items-center gap-3 text-left" aria-label="My jobs" data-testid="button-cleaner-home">
          <MadRiverMark className="h-9 w-9 shrink-0 rounded-full object-cover" />
          <span className="min-w-0">
            <span className="block text-sm font-semibold leading-tight">My jobs</span>
            <span className="block truncate text-xs text-muted-foreground">{me?.name ?? email}</span>
          </span>
        </button>
        {phone && (
          <Button asChild variant="outline" size="sm" className="h-9 gap-1.5" data-testid="button-cleaner-call-office">
            <a href={`tel:${dial(phone)}`} aria-label={`Call ${me?.office.name}`}><Phone className="h-4 w-4" /> Office</a>
          </Button>
        )}
        {/* Less-used pages live here so the home screen stays about today and the schedule. */}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Menu" data-testid="button-cleaner-menu">
              <Menu className="h-5 w-5" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem className="h-11 gap-2" onSelect={() => navigate("/time-off")} data-testid="link-cleaner-time-off">
              <CalendarOff className="h-4 w-4" /> Time off
              {timeOff.length > 0 && <span className="ml-auto rounded-full bg-muted px-1.5 text-xs text-muted-foreground">{timeOff.length}</span>}
            </DropdownMenuItem>
            <DropdownMenuItem className="h-11 gap-2" onSelect={() => navigate("/history")} data-testid="link-cleaner-history">
              <History className="h-4 w-4" /> {me?.pay ? "Past jobs & pay" : "Past jobs"}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Appearance</DropdownMenuLabel>
            {THEMES.map(t => (
              <DropdownMenuItem key={t.value} className="h-11 gap-2" onSelect={() => setPreference(t.value)} data-testid={`button-theme-${t.value}`}>
                <t.icon className="h-4 w-4" /> {t.label}
                {preference === t.value && <Check className="ml-auto h-4 w-4 text-primary" aria-label="Selected" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="h-11 gap-2" onSelect={() => signOut("#/crew")} data-testid="button-cleaner-sign-out">
              <LogOut className="h-4 w-4" /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <main className="pb-[env(safe-area-inset-bottom)]">
        <Switch>
          <Route path="/" component={CleanerJobsPage} />
          <Route path="/job/:id" component={CleanerJobPage} />
          <Route path="/history" component={CleanerHistoryPage} />
          <Route path="/time-off" component={CleanerTimeOffPage} />
          <Route><Redirect to="/" /></Route>
        </Switch>
      </main>
    </div>
  );
}
