import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { AlertTriangle, Camera, ClipboardCheck, ImagePlus, Loader2, RotateCcw, Trash2, X } from "lucide-react";
import { apiRequest, apiUrl, authHeaders, queryClient } from "@/lib/queryClient";
import { useToast } from "@/hooks/use-toast";
import { MAX_PHOTOS_PER_SECTION, photoUploadError, toJpeg } from "@/lib/image";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type Section = "damage" | "final_walkthrough" | "inspection";
// Office photos say who added them; cleaner photos (apiBase "/api/cleaner") say whether it was you.
export type Photo = { id: number; jobId: number; section: Section; originalName: string; size: number; createdAt: string; createdBy?: string; mine?: boolean };

/** Photos are private, so they're fetched with the sign-in header rather than a public URL. */
function usePhotoUrl(path: string) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let revoked = false, objectUrl = "";
    fetch(apiUrl(path), { headers: authHeaders() as HeadersInit })
      .then(r => (r.ok ? r.blob() : Promise.reject()))
      .then(b => { if (!revoked) { objectUrl = URL.createObjectURL(b); setSrc(objectUrl); } })
      .catch(() => !revoked && setFailed(true));
    return () => { revoked = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [path]);
  return { src, failed };
}

export function PhotoThumb({ photo, path, onOpen, onDelete }: { photo: { id: number; originalName: string }; path: string; onOpen: (src: string) => void; onDelete?: () => void }) {
  const { src, failed } = usePhotoUrl(path);
  return (
    <div className="group relative aspect-square overflow-hidden rounded-md border bg-muted">
      {src ? (
        <button className="h-full w-full" onClick={() => onOpen(src)} aria-label={`View ${photo.originalName}`} data-testid={`button-view-photo-${photo.id}`}>
          <img src={src} alt={photo.originalName} className="h-full w-full object-cover" />
        </button>
      ) : (
        <div className="flex h-full items-center justify-center text-[10px] text-muted-foreground">
          {failed ? "Unavailable" : <Loader2 className="h-4 w-4 animate-spin" />}
        </div>
      )}
      {onDelete && (
        <button
          onClick={onDelete}
          className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-foreground shadow-sm"
          aria-label={`Delete ${photo.originalName}`}
          data-testid={`button-delete-photo-${photo.id}`}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}

type Access = { apiBase: string; readOnly: boolean; canDelete: (p: Photo) => boolean };

function PhotoSection({ jobId, section, title, description, icon, action, photos, children, apiBase, readOnly, canDelete }: {
  jobId: number; section: Section; title: string; description: string; icon: React.ReactNode; action?: React.ReactNode; photos: Photo[]; children?: React.ReactNode;
} & Access) {
  const { toast } = useToast();
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  // Progress while sending; the result stays on screen (pop-ups replace each other) until dismissed.
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [result, setResult] = useState<{ added: number; failed: { file: File; reason: string }[]; skipped: number } | null>(null);
  const uploading = progress ? progress.total - progress.done : 0;
  const [viewing, setViewing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Photo | null>(null);
  const key = [`${apiBase}/jobs`, jobId, "photos"];
  const testKey = section;
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });

  const upload = async (files: FileList | File[] | null) => {
    const all = Array.from(files ?? []); // copy before clearing the inputs below
    if (input.current) input.current.value = "";
    if (camera.current) camera.current.value = "";
    if (!all.length) return;
    const room = Math.max(0, MAX_PHOTOS_PER_SECTION - photos.length);
    const list = all.slice(0, room);
    const failed: { file: File; reason: string }[] = [];
    let added = 0;
    setResult(null);
    if (list.length) setProgress({ done: 0, total: list.length });
    for (const file of list) {
      try {
        const blob = await toJpeg(file);
        const res = await fetch(apiUrl(`${apiBase}/jobs/${jobId}/photos?section=${section}&name=${encodeURIComponent(file.name)}`), {
          method: "POST", headers: { ...authHeaders(), "Content-Type": "image/jpeg" } as HeadersInit, body: blob,
        });
        if (!res.ok) failed.push({ file, reason: photoUploadError(null, res.status, (await res.json().catch(() => null))?.message) });
        else added++;
      } catch (err) {
        failed.push({ file, reason: photoUploadError(err) });
      }
      setProgress(p => p && { ...p, done: p.done + 1 });
    }
    setProgress(null);
    setResult({ added, failed, skipped: all.length - list.length });
    if (added) refresh();
  };

  const remove = useMutation({
    mutationFn: async (id: number) => apiRequest("DELETE", `${apiBase}/job-photos/${id}`),
    onSuccess: () => { refresh(); toast({ title: "Photo deleted" }); },
    onError: (err: Error) => toast({ title: "Couldn't delete photo", description: err.message, variant: "destructive" }),
    onSettled: () => setDeleting(null),
  });

  return (
    <Card data-testid={`card-photos-${testKey}`}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">{icon}<span className="min-w-0 flex-1">{title}</span>{action}</CardTitle>
        <p className="text-xs text-muted-foreground">{description}</p>
      </CardHeader>
      <CardContent className="space-y-3">
        {children}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {photos.map(p => <PhotoThumb key={p.id} photo={p} path={`${apiBase}/job-photos/${p.id}/file`} onOpen={setViewing} onDelete={!readOnly && canDelete(p) ? () => setDeleting(p) : undefined} />)}
        </div>
        {!readOnly && <div className="grid grid-cols-2 gap-2">
          <Button type="button" variant="outline" className="h-11 gap-1.5" onClick={() => camera.current?.click()} disabled={uploading > 0} data-testid={`button-take-photo-${testKey}`}>
            <Camera className="h-4 w-4" /> Take photo
          </Button>
          <Button type="button" variant="outline" className="h-11 gap-1.5" onClick={() => input.current?.click()} disabled={uploading > 0} data-testid={`button-add-photo-${testKey}`}>
            <ImagePlus className="h-4 w-4" /> Choose photos
          </Button>
        </div>}
        {progress && <div className="space-y-1" role="status" data-testid={`upload-progress-${testKey}`}>
          <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />Uploading {Math.min(progress.done + 1, progress.total)} of {progress.total}… keep this page open.</p>
          <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${(100 * progress.done) / progress.total}%` }} /></div>
        </div>}
        {result && <div role="status" className={`space-y-1.5 rounded-md border p-2.5 text-xs ${result.failed.length || result.skipped ? "border-destructive/50 bg-destructive/5" : ""}`} data-testid={`upload-result-${testKey}`}>
          <div className="flex items-start gap-2">
            <p className="min-w-0 flex-1 font-medium">
              {result.added ? `${result.added} photo${result.added === 1 ? "" : "s"} added` : "No photos added"}
              {result.failed.length ? ` · ${result.failed.length} didn't upload` : ""}
            </p>
            <button type="button" onClick={() => setResult(null)} aria-label="Dismiss" className="text-muted-foreground"><X className="h-3.5 w-3.5" /></button>
          </div>
          {result.failed.map((f, i) => <p key={i} className="break-words"><span className="font-medium">{f.file.name}</span>: {f.reason}</p>)}
          {result.skipped > 0 && <p>{result.skipped} not sent: this section holds {MAX_PHOTOS_PER_SECTION} photos.</p>}
          {result.failed.length > 0 && <Button type="button" size="sm" variant="outline" className="h-8 gap-1" onClick={() => upload(result.failed.map(f => f.file))} data-testid={`button-retry-photos-${testKey}`}>
            <RotateCcw className="h-3.5 w-3.5" /> Try again
          </Button>}
        </div>}
        <input
          ref={input} type="file" accept="image/*" multiple className="hidden"
          onChange={e => upload(e.target.files)} data-testid={`input-photo-${testKey}`}
        />
        {/* capture opens the rear camera directly; the Android photo picker may not offer one. */}
        <input
          ref={camera} type="file" accept="image/*" capture="environment" className="hidden"
          onChange={e => upload(e.target.files)} data-testid={`input-camera-${testKey}`}
        />
        {!photos.length && <p className="text-xs text-muted-foreground">No photos yet.</p>}
      </CardContent>

      <Dialog open={!!viewing} onOpenChange={o => !o && setViewing(null)}>
        <DialogContent className="max-w-4xl p-2">
          <DialogTitle className="sr-only">{title} photo</DialogTitle>
          {viewing && <img src={viewing} alt={`${title} photo`} className="max-h-[80vh] w-full rounded object-contain" />}
        </DialogContent>
      </Dialog>

      <AlertDialog open={!!deleting} onOpenChange={o => !o && setDeleting(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete this photo?</AlertDialogTitle>
            <AlertDialogDescription>It will be permanently removed from {title}. This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep photo</AlertDialogCancel>
            <AlertDialogAction onClick={() => deleting && remove.mutate(deleting.id)} data-testid="button-confirm-delete-photo">Delete</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

export function JobPhotos({ jobId, damageNotes, onSaveDamageNotes, saving, apiBase = "/api", readOnly = false, canDelete = () => true, inspection = false }: {
  jobId: number; damageNotes: string | null; onSaveDamageNotes: (notes: string) => void; saving: boolean;
  /** Office only: the inspector's photos. Cleaners never get these. */
  inspection?: boolean;
} & Partial<Access>) {
  const { data: photos = [] } = useQuery<Photo[]>({
    queryKey: [`${apiBase}/jobs`, jobId, "photos"],
    queryFn: async () => (await apiRequest("GET", `${apiBase}/jobs/${jobId}/photos`)).json(),
  });
  const access = { apiBase, readOnly, canDelete };
  const [notes, setNotes] = useState(damageNotes ?? "");
  useEffect(() => setNotes(damageNotes ?? ""), [damageNotes]);
  const changed = notes !== (damageNotes ?? "");

  return (
    <div className="space-y-4">
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <PhotoSection
        jobId={jobId} section="damage" title="Damage"
        description="Record anything damaged, broken or missing. Only you and your team can see these."
        icon={<AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-500" />}
        photos={photos.filter(p => p.section === "damage")} {...access}
      >
        {readOnly ? (
          notes ? <p className="whitespace-pre-wrap text-sm">{notes}</p> : null
        ) : <div className="space-y-2">
          <Textarea
            value={notes} onChange={e => setNotes(e.target.value)} rows={3} className="text-sm"
            placeholder="What's damaged, where, and when it was found"
            aria-label="Damage notes" data-testid="textarea-damage-notes"
          />
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => onSaveDamageNotes(notes)} disabled={!changed || saving} data-testid="button-save-damage-notes">
              Save Damage Notes
            </Button>
            {changed && (
              <Button size="sm" variant="ghost" onClick={() => setNotes(damageNotes ?? "")} className="gap-1">
                <X className="h-3.5 w-3.5" /> Cancel
              </Button>
            )}
          </div>
        </div>}
      </PhotoSection>
      <PhotoSection
        jobId={jobId} section="final_walkthrough" title="Final Walkthrough"
        description="Photos of the finished clean before you leave. Only you and your team can see these."
        icon={<ClipboardCheck className="h-4 w-4 text-primary" />}
        photos={photos.filter(p => p.section === "final_walkthrough")} {...access}
      />
      {inspection && <PhotoSection
        jobId={jobId} section="inspection" title="Inspection"
        description="The inspector's photos. Office only: cleaners see their grade, not these."
        icon={<ClipboardCheck className="h-4 w-4 text-status-partial" />}
        photos={photos.filter(p => p.section === "inspection")} {...access}
      />}
    </div>
    </div>
  );
}
