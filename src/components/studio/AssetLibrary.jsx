import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, FileAudio, FileType, Film, FolderPlus, Image as ImageIcon, Loader2, Search, Star, Trash2, Upload, XCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { TagInput } from "@/components/studio/TagInput";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ACCEPT_ATTR, MAX_UPLOAD_BYTES, formatBytes } from "@/lib/file-types";
import { createCollection, deleteAsset, deleteCollection, getAssetLink, setInCollection, updateAsset, uploadAsset } from "@/lib/library-fns";
import { licenceStatus } from "@/lib/rights";
import { assetsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const ALL = "__all__";
const NONE = "__none__";
const TYPE_ICONS = { image: ImageIcon, video: Film, audio: FileAudio, font: FileType };
const TYPE_LABELS = { image: "Images", video: "Videos", audio: "Audio", font: "Fonts" };

/** Width, height and length measured in the browser, so the library can show them. The server re-checks the file type. */
function measure(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    setTimeout(() => done({}), 5000);
    if (file.type.startsWith("image/")) {
      const img = new Image();
      img.onload = () => done({ width: img.naturalWidth, height: img.naturalHeight });
      img.onerror = () => done({});
      img.src = url;
    } else if (file.type.startsWith("video/") || file.type.startsWith("audio/")) {
      const el = document.createElement(file.type.startsWith("video/") ? "video" : "audio");
      el.preload = "metadata";
      el.onloadedmetadata = () => done({ width: el.videoWidth || undefined, height: el.videoHeight || undefined, duration_seconds: Number.isFinite(el.duration) ? el.duration : undefined });
      el.onerror = () => done({});
      el.src = url;
    } else done({});
  });
}

/**
 * The asset library. With `projectId` it shows and uploads into that project only;
 * without it, it is the whole workspace's library.
 */
export function AssetLibrary({ tenantId, projectId }) {
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [type, setType] = useState(ALL);
  const [favourites, setFavourites] = useState(false);
  const [collectionId, setCollectionId] = useState(ALL);
  const [openId, setOpenId] = useState(null);
  const [uploads, setUploads] = useState([]);
  const [dragging, setDragging] = useState(false);
  const [newCollection, setNewCollection] = useState(false);
  const fileInput = useRef(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const filters = {
    ...(projectId && { projectId }),
    ...(type !== ALL && { type }),
    ...(collectionId !== ALL && { collectionId }),
    favourites,
    search: debounced,
  };
  const { data, error, isPending, refetch, isFetching } = useQuery(assetsQuery(tenantId, filters));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "assets"] });
  const canEdit = data?.canEdit;

  async function uploadFiles(fileList) {
    const files = [...fileList].slice(0, 20);
    if (fileList.length > 20) toast("Uploading the first 20 files. Add the rest after these finish.");
    const batch = files.map((f) => ({ key: `${f.name}-${f.size}-${Math.random()}`, name: f.name, state: "waiting" }));
    setUploads((u) => [...batch, ...u].slice(0, 40));
    const setState = (key, patch) => setUploads((u) => u.map((x) => (x.key === key ? { ...x, ...patch } : x)));
    for (const [i, file] of files.entries()) {
      const { key } = batch[i];
      if (file.size > MAX_UPLOAD_BYTES) { setState(key, { state: "error", message: `Larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB` }); continue; }
      setState(key, { state: "uploading" });
      try {
        const form = new FormData();
        form.set("tenantId", tenantId);
        if (projectId) form.set("projectId", projectId);
        const dims = await measure(file);
        for (const [k, v] of Object.entries(dims)) if (v) form.set(k, String(v));
        form.set("file", file);
        const res = await uploadAsset({ data: form });
        setState(key, { state: "done", message: res.duplicate ? "Already in the library" : null });
      } catch (e) {
        setState(key, { state: "error", message: friendlyError(e) });
      }
    }
    refresh();
  }

  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (canEdit && e.dataTransfer.files?.length) uploadFiles(e.dataTransfer.files);
  };

  const removeCollection = useMutation({
    mutationFn: () => deleteCollection({ data: { tenantId, collectionId } }),
    onSuccess: () => { setCollectionId(ALL); refresh(); toast.success("Collection deleted. Its assets are still in the library."); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  const openAsset = data?.assets.find((a) => a.id === openId);

  return (
    <div
      onDragOver={(e) => { if (canEdit) { e.preventDefault(); setDragging(true); } }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setDragging(false); }}
      onDrop={onDrop}
      className="relative"
    >
      {dragging && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-primary bg-background/80 backdrop-blur-sm">
          <p className="text-lg font-medium text-primary">Drop files to upload</p>
        </div>
      )}

      <div className="mb-5 flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input aria-label="Search assets" placeholder="Search by name or tag" className="pl-9" maxLength={100} value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Select value={type} onValueChange={setType}>
            <SelectTrigger className="w-32" aria-label="Type"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All types</SelectItem>
              {Object.entries(TYPE_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={collectionId} onValueChange={(v) => (v === "__new__" ? setNewCollection(true) : setCollectionId(v))}>
            <SelectTrigger className="w-44" aria-label="Collection"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={ALL}>All assets</SelectItem>
              {data?.collections.map((c) => <SelectItem key={c.id} value={c.id}>{c.name} ({c.asset_ids.length})</SelectItem>)}
              {canEdit && <SelectItem value="__new__">+ New collection…</SelectItem>}
            </SelectContent>
          </Select>
          <Button variant={favourites ? "secondary" : "outline"} aria-pressed={favourites} onClick={() => setFavourites(!favourites)}>
            <Star className={cn("mr-1 h-4 w-4", favourites && "fill-amber-400 text-amber-400")} /> Favourites
          </Button>
          {canEdit && collectionId !== ALL && (
            <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={removeCollection.isPending}
              onClick={() => { if (window.confirm("Delete this collection? The assets in it stay in the library.")) removeCollection.mutate(); }}>
              Delete collection
            </Button>
          )}
          {canEdit && (
            <>
              <Button onClick={() => fileInput.current?.click()}><Upload className="mr-1 h-4 w-4" /> Upload</Button>
              <input ref={fileInput} type="file" multiple accept={ACCEPT_ATTR} className="hidden" onChange={(e) => { if (e.target.files?.length) uploadFiles(e.target.files); e.target.value = ""; }} />
            </>
          )}
        </div>
      </div>

      {uploads.length > 0 && <UploadList uploads={uploads} onClear={() => setUploads((u) => u.filter((x) => x.state === "uploading" || x.state === "waiting"))} />}

      {isPending && <Loading />}
      {error && <ErrorState error={error} onRetry={refetch} />}
      {data && (data.assets.length === 0 ? (
        <EmptyState
          icon={ImageIcon}
          title={debounced || type !== ALL || favourites || collectionId !== ALL ? "Nothing matches these filters" : "No assets yet"}
          description={canEdit ? "Upload logos, product photos, footage, voice recordings and fonts, or drag files here. Up to 25 MB each." : "Assets your team uploads will appear here."}
          action={canEdit && <Button onClick={() => fileInput.current?.click()}><Upload className="mr-1 h-4 w-4" /> Upload files</Button>}
        />
      ) : (
        <>
          <ul className={cn("grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5", isFetching && "opacity-70")}>
            {data.assets.map((a) => <AssetCard key={a.id} asset={a} onOpen={() => setOpenId(a.id)} />)}
          </ul>
          {data.total > data.assets.length && (
            <p className="mt-4 text-center text-xs text-muted-foreground">Showing the newest {data.assets.length} of {data.total}. Search or filter to find older files.</p>
          )}
        </>
      ))}

      {openAsset && (
        <AssetDialog
          key={openAsset.id}
          tenantId={tenantId}
          asset={openAsset}
          collections={data.collections}
          projects={data.projects}
          licences={data.licences ?? []}
          canEdit={canEdit}
          onClose={() => setOpenId(null)}
          onChanged={refresh}
        />
      )}
      {newCollection && <NewCollectionDialog tenantId={tenantId} onClose={(id) => { setNewCollection(false); if (id) { setCollectionId(id); refresh(); } }} />}
    </div>
  );
}

function AssetCard({ asset, onOpen }) {
  const Icon = TYPE_ICONS[asset.type] ?? FileType;
  return (
    <li>
      <button type="button" onClick={onOpen} className="group w-full overflow-hidden rounded-xl border border-border bg-card text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        <div className="relative flex aspect-square items-center justify-center bg-secondary/40">
          {asset.type === "image" && asset.preview_url ? (
            <img src={asset.preview_url} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : asset.type === "video" && asset.preview_url ? (
            <video src={`${asset.preview_url}#t=0.5`} preload="metadata" muted playsInline className="h-full w-full object-cover" />
          ) : (
            <Icon className="h-10 w-10 text-muted-foreground" aria-hidden="true" />
          )}
          {asset.type === "video" && <Film className="absolute left-2 top-2 h-4 w-4 text-white drop-shadow" aria-hidden="true" />}
          {asset.favourite && <Star className="absolute right-2 top-2 h-4 w-4 fill-amber-400 text-amber-400 drop-shadow" aria-label="Favourite" />}
        </div>
        <div className="p-3">
          <div className="truncate text-sm font-medium" title={asset.name}>{asset.name ?? "Untitled"}</div>
          <div className="mt-0.5 text-xs text-muted-foreground">
            {formatBytes(asset.size_bytes)}
            {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ""}
            {asset.duration_seconds ? ` · ${Math.round(asset.duration_seconds)} s` : ""}
          </div>
        </div>
      </button>
    </li>
  );
}

function UploadList({ uploads, onClear }) {
  const busy = uploads.some((u) => u.state === "uploading" || u.state === "waiting");
  return (
    <section aria-label="Uploads" className="mb-5 rounded-xl border border-border bg-card p-3">
      <div className="mb-2 flex items-center justify-between px-1 text-sm">
        <span className="font-medium">{busy ? "Uploading…" : "Uploads finished"}</span>
        {!busy && <Button size="sm" variant="ghost" onClick={onClear}>Clear</Button>}
      </div>
      <ul className="max-h-48 space-y-1 overflow-y-auto" aria-live="polite">
        {uploads.map((u) => (
          <li key={u.key} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm">
            {u.state === "done" && <CheckCircle2 className="h-4 w-4 shrink-0 text-primary" aria-label="Done" />}
            {u.state === "error" && <XCircle className="h-4 w-4 shrink-0 text-destructive" aria-label="Failed" />}
            {(u.state === "uploading" || u.state === "waiting") && <Loader2 className={cn("h-4 w-4 shrink-0", u.state === "uploading" ? "animate-spin text-primary" : "text-muted-foreground")} aria-label={u.state} />}
            <span className="min-w-0 flex-1 truncate">{u.name}</span>
            {u.message && <span className={cn("shrink-0 text-xs", u.state === "error" ? "text-destructive" : "text-muted-foreground")}>{u.message}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}

function AssetDialog({ tenantId, asset, collections, projects, licences, canEdit, onClose, onChanged }) {
  const [name, setName] = useState(asset.name ?? "");
  const [tags, setTags] = useState(asset.tags ?? []);
  const [projectId, setProjectId] = useState(asset.project_id ?? NONE);
  const [licenceId, setLicenceId] = useState(asset.licence_id ?? NONE);
  const licence = licences.find((l) => l.id === licenceId);
  const lStatus = licence ? licenceStatus(licence) : "missing";
  const [mediaUrl, setMediaUrl] = useState(asset.preview_url);
  const onError = (e) => toast.error(friendlyError(e));

  useEffect(() => {
    // Audio has no preview link in the list; fetch a short-lived one when opened.
    if (asset.type === "audio" && !mediaUrl) getAssetLink({ data: { tenantId, assetId: asset.id } }).then((r) => setMediaUrl(r.url)).catch(() => {});
  }, [asset.id, asset.type, mediaUrl, tenantId]);

  const update = useMutation({
    mutationFn: (changes) => updateAsset({ data: { tenantId, assetId: asset.id, changes } }),
    onSuccess: () => onChanged(),
    onError,
  });
  const remove = useMutation({
    mutationFn: () => deleteAsset({ data: { tenantId, assetId: asset.id } }),
    onSuccess: () => { toast.success("Moved to the bin"); onChanged(); onClose(); },
    onError,
  });
  const toggleCollection = useMutation({
    mutationFn: ({ collectionId, included }) => setInCollection({ data: { tenantId, collectionId, assetId: asset.id, included } }),
    onSuccess: () => onChanged(),
    onError,
  });
  const download = useMutation({
    mutationFn: () => getAssetLink({ data: { tenantId, assetId: asset.id } }),
    onSuccess: ({ url }) => window.open(url, "_blank", "noopener,noreferrer"),
    onError,
  });

  const dirty = name.trim() !== (asset.name ?? "") || JSON.stringify(tags) !== JSON.stringify(asset.tags ?? []) || projectId !== (asset.project_id ?? NONE) || licenceId !== (asset.licence_id ?? NONE);
  const Icon = TYPE_ICONS[asset.type] ?? FileType;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl" onOpenAutoFocus={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle className="truncate pr-8">{asset.name ?? "Untitled"}</DialogTitle>
          <DialogDescription>
            {asset.mime_type} · {formatBytes(asset.size_bytes)}
            {asset.width && asset.height ? ` · ${asset.width}×${asset.height}` : ""}
            {asset.duration_seconds ? ` · ${Math.round(asset.duration_seconds)} s` : ""} · added {formatDate(asset.created_date)}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-2 flex max-h-[40vh] min-h-40 items-center justify-center overflow-hidden rounded-xl bg-secondary/40">
          {asset.type === "image" && mediaUrl ? <img src={mediaUrl} alt={asset.name ?? ""} className="max-h-[40vh] object-contain" />
            : asset.type === "video" && mediaUrl ? <video src={mediaUrl} controls playsInline className="max-h-[40vh] w-full" />
            : asset.type === "audio" && mediaUrl ? <audio src={mediaUrl} controls className="w-full max-w-md" />
            : <Icon className="h-14 w-14 text-muted-foreground" aria-hidden="true" />}
        </div>

        <div className="mt-4 grid gap-5 md:grid-cols-2">
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="as-name">Name</Label>
              <Input id="as-name" maxLength={200} disabled={!canEdit} value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="as-tags">Tags</Label>
              {canEdit ? <TagInput id="as-tags" value={tags} onChange={setTags} placeholder="e.g. logo, hero, spring" max={30} />
                : <div className="flex flex-wrap gap-1.5">{tags.length ? tags.map((t) => <Badge key={t} variant="secondary">{t}</Badge>) : <span className="text-sm text-muted-foreground">No tags</span>}</div>}
            </div>
            <div className="space-y-2">
              <Label>Project</Label>
              <Select disabled={!canEdit} value={projectId} onValueChange={setProjectId}>
                <SelectTrigger aria-label="Project"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not in a project</SelectItem>
                  {projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-4">
            {collections.length > 0 && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">Collections</legend>
                <ul className="max-h-40 space-y-1.5 overflow-y-auto">
                  {collections.map((c) => (
                    <li key={c.id} className="flex items-center gap-2">
                      <Checkbox id={`col-${c.id}`} disabled={!canEdit || toggleCollection.isPending} checked={c.asset_ids.includes(asset.id)}
                        onCheckedChange={(v) => toggleCollection.mutate({ collectionId: c.id, included: v === true })} />
                      <Label htmlFor={`col-${c.id}`} className="font-normal">{c.name}</Label>
                    </li>
                  ))}
                </ul>
              </fieldset>
            )}
            <div className="space-y-1 text-sm">
              <div className="text-sm font-medium">Where it came from</div>
              <p className="text-muted-foreground">
                {asset.provenance?.source === "upload" ? `Uploaded by ${asset.provenance.uploaded_by ?? "a team member"}` : asset.provenance?.source === "generated" ? `Generated by ${asset.provenance.provider ?? asset.provenance.model}, approved by ${asset.provenance.uploaded_by ?? "a team member"}` : "Unknown"}
              </p>
            </div>
            <div className="space-y-2">
              <Label>Licence</Label>
              <Select disabled={!canEdit} value={licenceId} onValueChange={setLicenceId}>
                <SelectTrigger aria-label="Licence"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>No licence recorded</SelectItem>
                  {licences.map((l) => <SelectItem key={l.id} value={l.id}>{l.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className={cn("text-xs", lStatus === "active" && licence?.commercial_use ? "text-muted-foreground" : "text-amber-400")}>
                {lStatus === "missing" ? "Can't be used in paid work until a licence is recorded."
                  : lStatus === "expired" ? "This licence has expired."
                  : !licence.commercial_use ? "This licence doesn't allow commercial use."
                  : lStatus === "expiring" ? "This licence expires soon."
                  : licence.attribution_required ? `OK for commercial use with credit${licence.attribution_text ? `: "${licence.attribution_text}"` : ""}.` : "OK for commercial use."}
              </p>
            </div>
          </div>
        </div>

        <DialogFooter className="mt-6 flex-col-reverse gap-2 sm:flex-row sm:justify-between">
          <div className="flex gap-2">
            {canEdit && (
              <Button variant="ghost" className="text-destructive hover:text-destructive" disabled={remove.isPending}
                onClick={() => { if (window.confirm(`Move "${asset.name}" to the bin?`)) remove.mutate(); }}>
                <Trash2 className="mr-1 h-4 w-4" /> Delete
              </Button>
            )}
            {canEdit && (
              <Button variant="ghost" disabled={update.isPending} onClick={() => update.mutate({ favourite: !asset.favourite })}>
                <Star className={cn("mr-1 h-4 w-4", asset.favourite && "fill-amber-400 text-amber-400")} /> {asset.favourite ? "Unfavourite" : "Favourite"}
              </Button>
            )}
          </div>
          <div className="flex gap-2">
            <Button variant="outline" disabled={download.isPending} onClick={() => download.mutate()}><Download className="mr-1 h-4 w-4" /> Download</Button>
            {canEdit && (
              <Button disabled={!dirty || !name.trim() || update.isPending}
                onClick={() => update.mutate({ name: name.trim(), tags, project_id: projectId === NONE ? null : projectId, licence_id: licenceId === NONE ? null : licenceId }, { onSuccess: () => toast.success("Saved") })}>
                Save
              </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function NewCollectionDialog({ tenantId, onClose }) {
  const [name, setName] = useState("");
  const create = useMutation({
    mutationFn: () => createCollection({ data: { tenantId, name: name.trim() } }),
    onSuccess: ({ id }) => { toast.success("Collection created"); onClose(id); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose(null)}>
      <DialogContent className="sm:max-w-sm">
        <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><FolderPlus className="h-5 w-5" /> New collection</DialogTitle>
            <DialogDescription>Group assets across projects, for example "Logos" or "Approved product shots".</DialogDescription>
          </DialogHeader>
          <Input className="mt-5" autoFocus maxLength={80} aria-label="Collection name" placeholder="Collection name" value={name} onChange={(e) => setName(e.target.value)} />
          <DialogFooter className="mt-5">
            <Button type="button" variant="ghost" onClick={() => onClose(null)}>Cancel</Button>
            <Button type="submit" disabled={!name.trim() || create.isPending}>Create</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
