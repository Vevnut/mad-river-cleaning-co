import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Copy, KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import type { Staff } from "@shared/schema";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { useSubcontractors } from "@/components/subcontractors/sub-dialogs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";

type CleanerLogin = {
  id: string; email: string; active: boolean; staffId: number | null; subcontractorId: number | null;
  name: string; kind: "staff" | "subcontractor"; personActive: boolean;
};
const KEY = ["/api/team/cleaners"];
const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });

function AddLogin({ open, onOpenChange, taken, preset = "" }: { open: boolean; onOpenChange: (o: boolean) => void; taken: CleanerLogin[]; preset?: string }) {
  const { toast } = useToast();
  const { data: staff = [] } = useQuery<Staff[]>({ queryKey: ["/api/staff"] });
  const { data: subs = [] } = useSubcontractors();
  const [person, setPerson] = useState(""), [email, setEmail] = useState(""), [password, setPassword] = useState("");
  // Start fresh each time; opened from a staff member's row, they're already picked with their email filled in.
  useEffect(() => {
    if (!open) return;
    setPerson(preset); setPassword("");
    setEmail((preset.startsWith("staff:") ? staff.find(s => `staff:${s.id}` === preset)?.email : "") || "");
  }, [open, preset]);
  const freeStaff = staff.filter(s => s.active && !taken.some(t => t.staffId === s.id));
  // Many cleaners are on file as both staff and a subcontractor with the same name; the staff entry is the one to pick, so hide the copy.
  const staffNames = new Set(staff.filter(s => s.active).map(s => s.name.trim().toLowerCase()));
  const freeSubs = subs.filter(s => s.active && !taken.some(t => t.subcontractorId === s.id) && !staffNames.has(s.name.trim().toLowerCase()));
  const pick = (value: string) => {
    setPerson(value);
    const [kind, id] = value.split(":");
    const found = kind === "staff" ? staff.find(s => s.id === Number(id)) : subs.find(s => s.id === Number(id));
    if (found?.email && !email) setEmail(found.email);
  };
  const create = useMutation({
    mutationFn: async () => {
      const [kind, id] = person.split(":");
      return apiRequest("POST", "/api/team/cleaners", { email, password, [kind === "staff" ? "staffId" : "subcontractorId"]: Number(id) });
    },
    onSuccess: () => {
      refresh(); onOpenChange(false); setPerson(""); setEmail(""); setPassword("");
      toast({ title: "Cleaner login created", description: "Give them the email and password. They'll see only their own jobs." });
    },
    onError: (err: Error) => toast({ title: "Couldn't create login", description: err.message, variant: "destructive" }),
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add cleaner login</DialogTitle>
          <DialogDescription>They'll sign in at the same address as you and see only the jobs they're assigned to.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); create.mutate(); }}>
          <div className="space-y-2">
            <Label>Who is it for?</Label>
            <Select value={person} onValueChange={pick}>
              <SelectTrigger data-testid="select-cleaner-person"><SelectValue placeholder="Choose a staff member or subcontractor" /></SelectTrigger>
              <SelectContent>
                {freeStaff.length > 0 && <SelectGroup><SelectLabel>Staff</SelectLabel>
                  {freeStaff.map(s => <SelectItem key={`s${s.id}`} value={`staff:${s.id}`}>{s.name}</SelectItem>)}</SelectGroup>}
                {freeSubs.length > 0 && <SelectGroup><SelectLabel>Subcontractors</SelectLabel>
                  {freeSubs.map(s => <SelectItem key={`b${s.id}`} value={`sub:${s.id}`}>{s.name} (subcontractor)</SelectItem>)}</SelectGroup>}
              </SelectContent>
            </Select>
            {!freeStaff.length && !freeSubs.length && <p className="text-xs text-muted-foreground">Everyone active already has a login. Add people under Staff &amp; Roles or Subcontractors first.</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="cleaner-email">Email they'll sign in with</Label>
            <Input id="cleaner-email" type="email" autoComplete="off" value={email} onChange={e => setEmail(e.target.value)} required />
          </div>
          <div className="space-y-2">
            <Label htmlFor="cleaner-password">Password</Label>
            <Input id="cleaner-password" type="text" autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} required />
            <p className="text-xs text-muted-foreground">At least 12 characters. Share it with them privately; you can reset it here any time.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!person || create.isPending} data-testid="button-create-cleaner-login">Create login</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResetPassword({ login, onClose }: { login: CleanerLogin | null; onClose: () => void }) {
  const { toast } = useToast();
  const [password, setPassword] = useState("");
  const reset = useMutation({
    mutationFn: async () => apiRequest("PATCH", `/api/team/cleaners/${login!.id}`, { password }),
    onSuccess: () => { refresh(); onClose(); setPassword(""); toast({ title: "Password changed", description: "They've been signed out and need the new password." }); },
    onError: (err: Error) => toast({ title: "Couldn't change password", description: err.message, variant: "destructive" }),
  });
  return (
    <Dialog open={!!login} onOpenChange={o => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New password for {login?.name}</DialogTitle>
          <DialogDescription>This signs them out everywhere.</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={e => { e.preventDefault(); reset.mutate(); }}>
          <Input type="text" autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} aria-label="New password" required />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={reset.isPending}>Change password</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const ROLE_LABEL: Record<string, string> = { admin: "Admin", office: "Office", cleaner: "Cleaner", inspector: "Inspector" };

/**
 * Settings → Staff & Logins: everyone on staff with their cleaner login (or a button to add one),
 * then logins that belong to subcontractors. Who can sign in to My jobs, and turning them off.
 */
export function StaffAndLogins({ staffList, loading, onNew, onEdit, onDelete }: {
  staffList: Staff[]; loading: boolean; onNew: () => void; onEdit: (s: Staff) => void; onDelete: (s: Staff) => void;
}) {
  const { toast } = useToast();
  const { data: logins = [] } = useQuery<CleanerLogin[]>({ queryKey: KEY });
  const [adding, setAdding] = useState<string | null>(null); // "" = pick anyone, "staff:12" = that person
  const [resetting, setResetting] = useState<CleanerLogin | null>(null);
  const crewLink = `${window.location.origin}${window.location.pathname}#/crew`;
  const toggle = useMutation({
    mutationFn: async ({ id, active }: { id: string; active: boolean }) => apiRequest("PATCH", `/api/team/cleaners/${id}`, { active }),
    onSuccess: (_r, v) => { refresh(); toast({ title: v.active ? "Login turned on" : "Login turned off", description: v.active ? undefined : "They've been signed out." }); },
    onError: (err: Error) => toast({ title: "Couldn't change login", description: err.message, variant: "destructive" }),
  });
  const subLogins = logins.filter(l => !l.staffId);

  // The login part of a row: email, reset password, on/off.
  const loginControls = (l: CleanerLogin) => (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <KeyRound className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="min-w-0 truncate text-muted-foreground" data-testid={`text-login-${l.id}`}>{l.email}</span>
      <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setResetting(l)}>Reset password</Button>
      <label className="flex items-center gap-1.5 text-muted-foreground">
        <Switch checked={l.active} disabled={toggle.isPending} onCheckedChange={active => toggle.mutate({ id: l.id, active })} aria-label={`Login for ${l.name}`} />
        {l.active ? "On" : "Off"}
      </label>
    </div>
  );

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0 pb-3">
        <div>
          <CardTitle className="text-base">Staff &amp; Logins</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            Cleaners with a login see only their own jobs: address, entry instructions and codes, beds, checklist and photos. Subcontractors also see their pay.
            They never see prices, invoices, customer contact details or internal notes.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap justify-end gap-2">
          <Button size="sm" variant="outline" className="gap-1.5" onClick={() => setAdding("")} data-testid="button-add-cleaner-login"><KeyRound className="h-3.5 w-3.5" /> Add login</Button>
          <Button size="sm" className="gap-1.5" onClick={onNew} data-testid="button-new-staff"><Plus className="h-3.5 w-3.5" /> New Staff Member</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/40 p-3 text-sm">
          <span className="text-muted-foreground">Send cleaners this sign-in link:</span>
          <code className="min-w-0 flex-1 truncate text-xs" data-testid="text-crew-link">{crewLink}</code>
          <Button size="sm" variant="outline" className="gap-1.5" onClick={async () => {
            try { await navigator.clipboard.writeText(crewLink); toast({ title: "Link copied", description: "Text it to your cleaners. They can add it to their home screen." }); }
            catch { toast({ title: "Couldn't copy", description: "Press and hold the link to copy it instead." }); }
          }}><Copy className="h-3.5 w-3.5" /> Copy</Button>
        </div>

        {loading ? <p className="text-sm text-muted-foreground">Loading…</p> : !staffList.length ? (
          <p className="py-6 text-center text-sm text-muted-foreground" data-testid="empty-staff-list">No staff members yet.</p>
        ) : (
          <ul className="space-y-2">
            {staffList.map(s => {
              const login = logins.find(l => l.staffId === s.id);
              return (
                <li key={s.id} className="flex items-start justify-between gap-3 rounded-md border p-3" data-testid={`row-staff-${s.id}`}>
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div className="mt-1.5 h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: s.colorTag }} data-testid={`swatch-staff-${s.id}`} />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="max-w-full truncate text-sm font-medium">{s.name}</p>
                        <Badge variant="outline" className="shrink-0 text-[10px]">{ROLE_LABEL[s.role]}</Badge>
                        {!s.active && <Badge variant="outline" className="shrink-0 text-[10px] text-muted-foreground">Inactive</Badge>}
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{[s.email, s.phone].filter(Boolean).join(" · ")}</p>
                      {login ? loginControls(login) : s.active && (
                        <Button variant="outline" size="sm" className="h-7 gap-1 px-2 text-xs" onClick={() => setAdding(`staff:${s.id}`)} data-testid={`button-add-login-staff-${s.id}`}>
                          <KeyRound className="h-3.5 w-3.5" /> Add login
                        </Button>
                      )}
                    </div>
                  </div>
                  <div className="flex shrink-0 gap-1">
                    <Button size="icon" variant="ghost" className="h-8 w-8" onClick={() => onEdit(s)} aria-label={`Edit ${s.name}`} data-testid={`button-edit-staff-${s.id}`}><Pencil className="h-3.5 w-3.5" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-destructive" onClick={() => onDelete(s)} aria-label={`Delete ${s.name}`} data-testid={`button-delete-staff-${s.id}`}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {subLogins.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Subcontractor logins</p>
            <ul className="space-y-2">
              {subLogins.map(l => (
                <li key={l.id} className="space-y-1 rounded-md border p-3" data-testid={`row-cleaner-login-${l.id}`}>
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                    {l.name}<Badge variant="secondary">Subcontractor</Badge>
                    {!l.personActive && <Badge variant="outline">Inactive person</Badge>}
                  </p>
                  {loginControls(l)}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
      <AddLogin open={adding !== null} onOpenChange={o => !o && setAdding(null)} taken={logins} preset={adding ?? ""} />
      <ResetPassword login={resetting} onClose={() => setResetting(null)} />
    </Card>
  );
}
