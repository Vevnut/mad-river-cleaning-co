import { useState } from "react";
import { Link, useLocation } from "wouter";
import {
  LayoutDashboard, Users, Home, CalendarDays, ClipboardList, ChevronDown, ArrowUp, ArrowDown, SlidersHorizontal, RotateCcw, Check,
  Receipt, FileSignature, BarChart3, Settings, BedDouble, Wallet, HardHat, Sparkles, Package, Lightbulb,
} from "lucide-react";
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupContent, SidebarGroupLabel,
  SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarHeader, SidebarFooter,
  useSidebar,
} from "@/components/ui/sidebar";
import { MadRiverLogo } from "@/components/logo";

type Item = { title: string; url: string; icon: typeof Home; testId: string };
const item = (title: string, url: string, icon: typeof Home, testId: string): Item => ({ title, url, icon, testId });

// Every page in the menu, by id. Dashboard stays on top and Settings at the bottom.
const PAGES: Item[] = [
  item("Stays", "/stays", BedDouble, "stays"),
  item("Scheduling", "/scheduling", CalendarDays, "scheduling"),
  item("Jobs", "/jobs", ClipboardList, "jobs"),
  item("Customers", "/customers", Users, "customers"),
  item("Properties", "/properties", Home, "properties"),
  item("Deep Cleaning", "/deep-cleaning", Sparkles, "deep-cleaning"),
  item("Supplies", "/supplies", Package, "supplies"),
  item("Quotes", "/quotes", FileSignature, "quotes"),
  item("Invoices", "/invoices", Receipt, "invoices"),
  item("Expenses", "/expenses", Wallet, "expenses"),
  item("Reports", "/reports", BarChart3, "reports"),
  item("Subcontractors", "/subcontractors", HardHat, "subcontractors"),
  item("Feature Requests", "/feature-requests", Lightbulb, "feature-requests"),
];
const byId = new Map(PAGES.map(p => [p.testId, p]));
const DASHBOARD = item("Dashboard", "/", LayoutDashboard, "dashboard");
const SETTINGS = item("Settings", "/settings", Settings, "settings");

type Group = { id: string; label: string; items: string[] };
const DEFAULT: Group[] = [
  { id: "bookings", label: "Bookings & cleaning", items: ["stays", "scheduling", "jobs"] },
  { id: "clients", label: "Clients", items: ["customers", "properties"] },
  { id: "upkeep", label: "Upkeep", items: ["deep-cleaning", "supplies"] },
  { id: "money", label: "Money", items: ["quotes", "invoices", "expenses", "reports"] },
  { id: "team", label: "Team", items: ["subcontractors", "feature-requests"] },
];

// Layout and folded headings are kept per browser. Storage can be off (private windows), so never rely on it.
const LAYOUT_KEY = "mrcc.nav.layout", FOLD_KEY = "mrcc.nav.collapsed";
const read = <T,>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; } };
const write = (key: string, v: unknown) => { try { v == null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage off */ } };

/**
 * A saved layout, cleaned up: unknown pages dropped, each page listed once, and any page added
 * to the app since it was saved put back in its default group, so nothing ever goes missing.
 */
function normalize(saved: unknown): Group[] {
  if (!Array.isArray(saved)) return DEFAULT;
  const seen = new Set<string>();
  const groups: Group[] = saved.filter((g: any) => g && typeof g.id === "string").map((g: any) => ({
    id: g.id, label: String(g.label ?? "").slice(0, 40) || "Group",
    items: (Array.isArray(g.items) ? g.items : []).filter((id: any) => byId.has(id) && !seen.has(id) && seen.add(id)),
  }));
  for (const d of DEFAULT) for (const id of d.items) if (!seen.has(id)) {
    let g = groups.find(x => x.id === d.id);
    if (!g) groups.push(g = { id: d.id, label: d.label, items: [] });
    g.items.push(id); seen.add(id);
  }
  return groups.length ? groups : DEFAULT;
}

export function AppSidebar() {
  const [location] = useLocation();
  const { setOpenMobile } = useSidebar();
  const [groups, setGroups] = useState<Group[]>(() => normalize(read(LAYOUT_KEY, null)));
  const [folded, setFolded] = useState<string[]>(() => read(FOLD_KEY, []));
  const [editing, setEditing] = useState(false);
  const isActive = (url: string) => (url === "/" ? location === "/" : location.startsWith(url));
  const toggle = (id: string) => setFolded(f => { const next = f.includes(id) ? f.filter(x => x !== id) : [...f, id]; write(FOLD_KEY, next); return next; });
  const change = (fn: (gs: Group[]) => Group[]) => setGroups(gs => { const next = fn(gs.map(g => ({ ...g, items: [...g.items] }))); write(LAYOUT_KEY, next); return next; });
  const swap = <T,>(list: T[], i: number, j: number) => { if (j < 0 || j >= list.length) return list; [list[i], list[j]] = [list[j], list[i]]; return list; };

  const moveGroup = (gi: number, by: number) => change(gs => swap(gs, gi, gi + by));
  const moveItem = (gi: number, ii: number, by: number) => change(gs => { swap(gs[gi].items, ii, ii + by); return gs; });
  const regroup = (gi: number, ii: number, to: string) => change(gs => {
    const [id] = gs[gi].items.splice(ii, 1);
    gs.find(g => g.id === to)!.items.push(id);
    return gs;
  });
  const rename = (gi: number, label: string) => change(gs => { gs[gi].label = label.slice(0, 40); return gs; });
  const reset = () => { write(LAYOUT_KEY, null); setGroups(DEFAULT); };

  const link = (it: Item) => (
    <SidebarMenuItem key={it.testId}>
      <SidebarMenuButton asChild isActive={isActive(it.url)} data-testid={`link-nav-${it.testId}`}>
        <Link href={it.url} onClick={() => setOpenMobile(false)}>
          <it.icon />
          <span>{it.title}</span>
        </Link>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
  const arrow = (dir: "up" | "down", label: string, disabled: boolean, onClick: () => void) => (
    <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
      className="rounded p-0.5 text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground disabled:opacity-25 disabled:hover:bg-transparent">
      {dir === "up" ? <ArrowUp className="h-3.5 w-3.5" /> : <ArrowDown className="h-3.5 w-3.5" />}
    </button>
  );

  return (
    <Sidebar>
      <SidebarHeader className="px-3 py-3">
        <MadRiverLogo className="flex items-center gap-2 px-1" />
      </SidebarHeader>
      <SidebarContent className="gap-0">
        <SidebarGroup className="pb-0">
          <SidebarGroupContent><SidebarMenu>{link(DASHBOARD)}</SidebarMenu></SidebarGroupContent>
        </SidebarGroup>

        {editing ? (
          <div className="space-y-3 px-2 py-2" data-testid="nav-editor">
            <p className="px-1 text-xs text-sidebar-foreground/70">Rename headings, use the arrows to reorder, and pick a group to move a page. Saved in this browser.</p>
            {groups.map((g, gi) => (
              <div key={g.id} className="rounded-md border border-sidebar-border p-1.5" data-testid={`nav-edit-group-${g.id}`}>
                <div className="flex items-center gap-1">
                  <input value={g.label} onChange={e => rename(gi, e.target.value)} onBlur={e => { if (!e.target.value.trim()) rename(gi, "Group"); }}
                    aria-label={`Heading name for ${g.label}`} maxLength={40}
                    className="min-w-0 flex-1 rounded bg-transparent px-1 py-0.5 text-xs font-medium text-sidebar-foreground outline-none ring-sidebar-ring focus:ring-1" />
                  {arrow("up", `Move ${g.label} up`, gi === 0, () => moveGroup(gi, -1))}
                  {arrow("down", `Move ${g.label} down`, gi === groups.length - 1, () => moveGroup(gi, 1))}
                </div>
                {!g.items.length && <p className="px-1 py-1 text-[11px] text-sidebar-foreground/50">Empty: hidden from the menu</p>}
                <ul className="mt-1 space-y-0.5">
                  {g.items.map((id, ii) => {
                    const p = byId.get(id)!;
                    return (
                      <li key={id} className="flex items-center gap-1 rounded px-1 py-0.5 text-sm text-sidebar-foreground hover:bg-sidebar-accent/50">
                        <p.icon className="h-3.5 w-3.5 shrink-0 opacity-70" />
                        <span className="min-w-0 flex-1 truncate text-xs">{p.title}</span>
                        <select value={g.id} onChange={e => regroup(gi, ii, e.target.value)} aria-label={`Group for ${p.title}`} title="Move to another group"
                          className="max-w-[4.5rem] rounded border border-sidebar-border bg-sidebar px-0.5 py-0 text-[10px] text-sidebar-foreground/80">
                          {groups.map(o => <option key={o.id} value={o.id}>{o.label || "Group"}</option>)}
                        </select>
                        {arrow("up", `Move ${p.title} up`, ii === 0, () => moveItem(gi, ii, -1))}
                        {arrow("down", `Move ${p.title} down`, ii === g.items.length - 1, () => moveItem(gi, ii, 1))}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        ) : groups.filter(g => g.items.length).map(g => {
          // A folded group still opens while you're on one of its pages.
          const items = g.items.map(id => byId.get(id)!);
          const open = !folded.includes(g.id) || items.some(i => isActive(i.url));
          return (
            <SidebarGroup key={g.id} className="py-1">
              <SidebarGroupLabel asChild>
                <button type="button" onClick={() => toggle(g.id)} aria-expanded={open} className="flex w-full items-center justify-between hover:text-sidebar-foreground" data-testid={`button-nav-group-${g.id}`}>
                  {g.label}
                  <ChevronDown className={`h-3.5 w-3.5 transition-transform ${open ? "" : "-rotate-90"}`} />
                </button>
              </SidebarGroupLabel>
              {open && <SidebarGroupContent><SidebarMenu>{items.map(link)}</SidebarMenu></SidebarGroupContent>}
            </SidebarGroup>
          );
        })}
      </SidebarContent>
      <SidebarFooter className="px-2 py-2">
        {editing ? (
          <div className="flex gap-1">
            <button type="button" onClick={reset} className="flex flex-1 items-center justify-center gap-1 rounded-md border border-sidebar-border px-2 py-1.5 text-xs text-sidebar-foreground hover:bg-sidebar-accent" data-testid="button-nav-reset">
              <RotateCcw className="h-3.5 w-3.5" />Reset
            </button>
            <button type="button" onClick={() => setEditing(false)} className="flex flex-1 items-center justify-center gap-1 rounded-md bg-sidebar-primary px-2 py-1.5 text-xs font-medium text-sidebar-primary-foreground" data-testid="button-nav-done">
              <Check className="h-3.5 w-3.5" />Done
            </button>
          </div>
        ) : (
          <SidebarMenu>
            {link(SETTINGS)}
            <SidebarMenuItem>
              <SidebarMenuButton onClick={() => setEditing(true)} className="text-sidebar-foreground/60" data-testid="button-nav-customize">
                <SlidersHorizontal /><span>Customize menu</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        )}
      </SidebarFooter>
    </Sidebar>
  );
}
