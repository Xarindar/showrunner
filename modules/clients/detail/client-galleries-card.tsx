"use client";
import { BackLink } from "@/components/ui/back-link";
import { useNotify } from "@/components/ui/notifications";

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import { ArrowLeft, Check, ChevronLeft, ChevronRight, Copy, Download, ExternalLink, ImagePlus, Mail, Search, Upload, X } from "lucide-react";
import { Button, ButtonAnchor } from "@/components/ui/button";
import { AssetPicker, type AssetPickerAsset } from "@/components/ui/asset-picker";
import { AdminMobileHeaderSlot } from "@/shell/admin-mobile-header";
import { SkeletonBlock } from "@/components/ui/states";
import { Dialog } from "@/components/ui/dialog";
import { Modal } from "@/components/ui/modal";
import {
  addClientGalleryMediaAction, browseClientGalleryMediaAction, createClientGalleryAction, createClientGalleryLinkAction,
  getClientGalleryWorkspace, sendClientGalleryEmailAction, uploadClientGalleryPhotoAction
} from "@/modules/portfolio/client-actions";
import { clientGalleryLocalImageStatus, clientGalleryBatchError, clientGalleryUploadBatchMaxFiles, clientGalleryPageSize, clientGalleryImageTypes, clientGalleryUploadMaxBytes, type ClientGalleryPhotoPage, type ClientGalleryWorkspace } from "@/modules/portfolio/client-gallery-validation";
import styles from "./client-galleries.module.css";
import mediaStyles from "@/modules/media/media-library.module.css";

type UploadRow = { file: File; status: "ready" | "uploading" | "done" | "failed"; error?: string };
const emptyPage: ClientGalleryPhotoPage = { assets: [], folders: [], total: 0, page: 1, pageCount: 1 };

function currencyAmount(cents: number | null, currency: string | null) {
  if (cents === null || !currency) return "Not configured";
  try { return new Intl.NumberFormat("en", { style: "currency", currency }).format(cents / 100); }
  catch { return `${(cents / 100).toFixed(2)} ${currency}`; }
}

export function ClientSessionDetail({ clientId, initialWorkspace, initialGalleryId = "", initialBookingId = "", openUpload = false }: {
  clientId: string; initialWorkspace: ClientGalleryWorkspace; initialGalleryId?: string; initialBookingId?: string; openUpload?: boolean;
}) {
  const [workspace, setWorkspace] = useState(initialWorkspace);
  const [galleryId, setGalleryId] = useState(initialGalleryId);
  const [creating, setCreating] = useState(openUpload);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [sendRequestId, setSendRequestId] = useState(() => crypto.randomUUID());
  const [emailNotice, setEmailNotice] = useState("");
  const notify = useNotify();
  const [searchDraft, setSearchDraft] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [photos, setPhotos] = useState<ClientGalleryPhotoPage>(emptyPage);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const [previewPhotos, setPreviewPhotos] = useState<ClientGalleryPhotoPage>(emptyPage);
  const [previewError, setPreviewError] = useState("");
  const [loadedPreviewId, setLoadedPreviewId] = useState("");
  const [failedPreviewId, setFailedPreviewId] = useState("");
  const previewPage = previewIndex === null ? 1 : Math.floor(previewIndex / clientGalleryPageSize) + 1;
  const previewLoading = previewPhotos.page !== previewPage;
  const previewPhoto = previewIndex === null || previewLoading ? null : previewPhotos.assets[previewIndex % clientGalleryPageSize];
  const [photosLoading, setPhotosLoading] = useState(Boolean(initialGalleryId && initialWorkspace.canManageMedia));
  const [photosError, setPhotosError] = useState("");
  const [revision, setRevision] = useState(0);
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [uploading, setUploading] = useState(false);
  const stopUpload = useRef(false);
  const uploadInput = useRef<HTMLInputElement>(null);
  const gallery = workspace.galleries.find((item) => item.id === galleryId);
  const session = workspace.sessions.find(item => item.id === initialBookingId);
  const sessionTitle = gallery?.title || session?.name || "Session";
  const imageStatus = clientGalleryLocalImageStatus(gallery?.imageStatus, uploading, uploads);
  const processingImages = imageStatus === "Images processing";
  const finishedUploads = uploads.filter(row => row.status === "done" || row.status === "failed").length;
  const showGallerySkeleton = photosLoading || processingImages;

  const scopeWorkspace = useCallback((next: ClientGalleryWorkspace): ClientGalleryWorkspace => ({
    ...next,
    galleries: next.galleries.filter(item => initialBookingId ? item.bookingId === initialBookingId : item.id === initialGalleryId),
    sessions: next.sessions.filter(item => item.id === initialBookingId)
  }), [initialBookingId, initialGalleryId]);


  useEffect(() => {
    if (!galleryId || !workspace.canManageMedia) return;
    let current = true;
    Promise.resolve().then(() => {
      if (!current) return;
      setPhotosLoading(true);
      setPhotosError("");
      return browseClientGalleryMediaAction({ clientId, galleryId, query, page, mode: "gallery" });
    })
      .then((result) => {
        if (!current || !result) return;
        if (result.ok) setPhotos(result.data);
        else { setPhotos(emptyPage); setPhotosError(result.error); }
      }).catch(() => { if (current) setPhotosError("Photos could not be loaded. Try again."); })
      .finally(() => { if (current) setPhotosLoading(false); });
    return () => { current = false; };
  }, [clientId, galleryId, query, page, revision, workspace.canManageMedia]);


  useEffect(() => {
    if (uploading || gallery?.imageStatus !== "Images processing") return;
    let current = true;
    const timer = setInterval(() => { void getClientGalleryWorkspace(clientId).then(next => {
      if (current) { setWorkspace(scopeWorkspace(next)); setRevision(value => value + 1); }
    }).catch(() => {}); }, 3000);
    return () => { current = false; clearInterval(timer); };
  }, [clientId, gallery?.imageStatus, uploading, scopeWorkspace]);

  async function reload() {
    setWorkspace(scopeWorkspace(await getClientGalleryWorkspace(clientId)));
    setRevision((value) => value + 1);
  }

  function resetBrowse() { setSearchDraft(""); setQuery(""); setPage(1); }

  async function ensureGallery() {
    if (galleryId) return galleryId;
    if (!session) { notify("This session is unavailable. Reopen it from the client page.", "danger"); return; }
    const result = await createClientGalleryAction({
      clientId, requestId, bookingId: session.id, title: session.name.slice(0, 160), sessionDate: session.date
    });
    if (!result.ok) { notify(result.error, "danger"); return; }
    setGalleryId(result.data.galleryId);
    await reload();
    return result.data.galleryId;
  }

  async function saveUploads() {
    if (busy || !uploads.some(row => row.status === "ready")) return;
    setBusy(true);
    try {
      const target = await ensureGallery();
      if (!target) return;
      resetBrowse();
      setCreating(false);
      await uploadBatch(target);
    } catch { notify("The session could not be opened. Please try again.", "danger"); }
    finally { setBusy(false); }
  }

  async function addSelected(selection: AssetPickerAsset[]) {
    if (busy || !selection.length) return false;
    setBusy(true);
    try {
      const target = await ensureGallery();
      if (!target) return false;
      const result = await addClientGalleryMediaAction({ clientId, galleryId: target, assetIds: selection.map(asset => asset.id) });
      if (!result.ok) { notify(result.error, "danger"); return false; }
      await reload();
      resetBrowse();
      setUploads([]);
      setCreating(false);
      notify(result.data.added ? `${result.data.added} photo${result.data.added === 1 ? "" : "s"} added to this session.` : "These photos are already in this session.");
      return true;
    } catch { notify("Photos could not be added. Your selection is saved here. Try again.", "danger"); return false; }
    finally { setBusy(false); }
  }

  function selectUploads(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    const batchError = clientGalleryBatchError(files);
    if (batchError) { setUploads([]); notify(batchError, "danger"); event.target.value = ""; return; }
    setUploads(files.map((file) => ({ file, status: file.size > clientGalleryUploadMaxBytes || !(clientGalleryImageTypes as readonly string[]).includes(file.type) ? "failed" : "ready", error: file.size > clientGalleryUploadMaxBytes ? "Exceeds 25 MiB per photo." : !(clientGalleryImageTypes as readonly string[]).includes(file.type) ? "Use JPG, PNG, WebP, or GIF." : undefined })));
  }

  async function uploadBatch(targetGalleryId = galleryId) {
    if (uploading || !uploads.some((row) => row.status === "ready")) return;
    const batchError = clientGalleryBatchError(uploads.map(row => row.file));
    if (batchError) { notify(batchError, "danger"); return; }
    stopUpload.current = false; setUploading(true);
    const preventExit = (event: BeforeUnloadEvent) => { event.preventDefault(); };
    window.addEventListener("beforeunload", preventExit);
    const rows = [...uploads];
    let completed = 0;
    try {
      for (let index = 0; index < rows.length; index += 1) {
        if (stopUpload.current) break;
        if (rows[index].status !== "ready") continue;
        rows[index] = { ...rows[index], status: "uploading" }; setUploads([...rows]);
        const form = new FormData();
        form.set("clientId", clientId); form.set("galleryId", targetGalleryId); form.set("file", rows[index].file);
        try {
          const result = await uploadClientGalleryPhotoAction(form);
          rows[index] = { ...rows[index], status: result.ok ? "done" : "failed", error: result.ok ? undefined : result.error };
          if (result.ok) completed += 1;
        } catch {
          rows[index] = { ...rows[index], status: "failed", error: "Upload status is uncertain. Check this shoot or Media before uploading this file again." };
        }
        setUploads([...rows]);
      }
      await reload();
      if (completed) notify(`${completed} photo${completed === 1 ? "" : "s"} added to this shoot.`);
    } catch { notify("The photo list could not refresh. Check the file statuses below before retrying.", "danger"); }
    finally { window.removeEventListener("beforeunload", preventExit); setUploading(false); }
  }

  async function copyLink() {
    if (!gallery?.accessPath) return;
    try {
      await navigator.clipboard.writeText(new URL(gallery.accessPath, window.location.origin).toString());
      notify("Private link copied.");
    } catch { notify("Copy was unavailable. Open the private gallery and copy its address from your browser.", "danger"); }
  }

  async function createLink() {
    if (busy) return;
    setBusy(true);
    try {
      const result = await createClientGalleryLinkAction({ clientId, galleryId });
      if (!result.ok) { notify(result.error, "danger"); return; }
      await reload(); notify("Client access link created.");
    } catch { notify("The private link could not be created. Please try again.", "danger"); }
    finally { setBusy(false); }
  }

  async function sendEmail() {
    if (sending || busy || uploading || imageStatus !== "Ready") return;
    setSending(true);
    try {
      const result = await sendClientGalleryEmailAction({ clientId, galleryId, requestId: sendRequestId });
      if (!result.ok) { notify(result.error, "danger"); return; }
      setEmailNotice(`Email queued for ${result.data.recipientEmail}. Track delivery in Communications.`);
      setSendRequestId(crypto.randomUUID()); setSendOpen(false);
      notify("Session photo email queued.");
    } catch { notify("Email status is uncertain. Check Communications before retrying.", "danger"); }
    finally { setSending(false); }
  }

  useEffect(() => {
    if (previewIndex === null) return;
    const navigatePhoto = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        setPreviewIndex(index => index === null ? null : Math.max(0, Math.min(previewPhotos.total - 1, index + (event.key === "ArrowRight" ? 1 : -1))));
      }
    };
    window.addEventListener("keydown", navigatePhoto);
    return () => window.removeEventListener("keydown", navigatePhoto);
  }, [previewIndex, previewPhotos.total]);

  useEffect(() => {
    if (previewIndex === null) return;
    let current = true;
    Promise.resolve().then(() => {
      if (!current) return;
      setPreviewError("");
      if (previewPhotos.page === previewPage) return;
      return browseClientGalleryMediaAction({ clientId, galleryId, query, page: previewPage, folder: "", mode: "gallery" });
    }).then(result => {
      if (!current || !result) return;
      if (result.ok && result.data.assets.length) setPreviewPhotos(result.data);
      else setPreviewError(result.ok ? "This photo is no longer available." : result.error);
    }).catch(() => { if (current) setPreviewError("The photo could not load. Go back or close the viewer and try again."); });
    return () => { current = false; };
  }, [clientId, galleryId, query, previewPage, previewPhotos.page, previewIndex]);

  const photoGrid = (
    <>
      {photosError ? <div className="error" role="alert">{photosError} <Button size="sm" type="button" variant="ghost" onClick={() => setRevision((value) => value + 1)}>Try again</Button></div> : null}
      {!showGallerySkeleton && !photosError && !photos.assets.length ? <p className={styles.empty}>{query ? "No photos match this search." : "Upload photos or choose from Media to get started."}</p> : null}
      <div aria-label={showGallerySkeleton ? "Loading session photos" : undefined} aria-busy={photosLoading || processingImages} className={styles.galleryGrid}>
        {showGallerySkeleton ? Array.from({ length: 8 }, (_, index) => <SkeletonBlock aria-hidden="true" className={styles.photoSkeleton} key={index} />) : null}
        {!showGallerySkeleton && !photosError ? photos.assets.map((photo, index) => {
          return <button aria-label={`View ${photo.filename}`} className={styles.galleryTile} key={photo.id} onClick={() => { setPreviewPhotos(photos); setPreviewError(""); setPreviewIndex((photos.page - 1) * clientGalleryPageSize + index); }} type="button">
            <span className={`${mediaStyles.thumb} ${styles.galleryThumb}`}><Image alt={photo.alt} height={300} loading={index < 6 ? "eager" : "lazy"} src={photo.thumbnailUrl} unoptimized width={400} /></span>
          </button>;
        }) : null}
      </div>
      {photos.pageCount > 1 && !photosLoading && !showGallerySkeleton ? <nav aria-label="Shoot photo pages" className={styles.pagination}>
        <Button disabled={photos.page <= 1 || busy} onClick={() => setPage(photos.page - 1)} size="sm" type="button" variant="secondary">Previous</Button>
        <span>Page {photos.page} of {photos.pageCount} · {photos.total} photos</span>
        <Button disabled={photos.page >= photos.pageCount || busy} onClick={() => setPage(photos.page + 1)} size="sm" type="button" variant="secondary">Next</Button>
      </nav> : null}
    </>
  );

  return (
    <div className={`${styles.body} ${mediaStyles.libraryWorkspace} stack has-mobile-shell-header`}>
      <AdminMobileHeaderSlot backHref={`/admin/clients/${clientId}`} title={sessionTitle} />
      <header className={`page-header clients-detail-header ${styles.sessionHeader}`}><div className={`clients-detail-heading ${styles.sessionHeading}`}><BackLink href={`/admin/clients/${clientId}`} size="sm" variant="ghost"><ArrowLeft aria-hidden="true" size={15} /><span className={styles.clientBackName}>{workspace.clientName || "Client"}</span><span className={styles.mobileBackLabel}>Back</span></BackLink><h1 title={sessionTitle}>{sessionTitle}</h1></div><div className={styles.headerActions}>
        <Button aria-label="Upload photos" disabled={busy || uploading || sending || (!workspace.canUpload && !workspace.canManageMedia)} onClick={() => { setUploads([]); setRequestId(crypto.randomUUID()); setCreating(true); }} size="sm" type="button" variant="secondary"><Upload aria-hidden="true" size={15} /><span className={styles.headerActionLabel}>Upload</span></Button>
        <Button aria-label="Send to client" disabled={!gallery || busy || uploading || sending || imageStatus !== "Ready"} onClick={() => setSendOpen(true)} size="sm" type="button"><Mail aria-hidden="true" size={15} /><span className={styles.headerActionLabel}>Send</span></Button>
      </div></header>
      {processingImages ? <aside className={`ui-card ${styles.processingNotice}`}>
        <p role="status">Client Images Processing</p>
        <div aria-label="Image processing progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={uploading && uploads.length ? Math.round(finishedUploads / uploads.length * 100) : undefined} aria-valuetext={uploading && uploads.length ? `${finishedUploads} of ${uploads.length} files finished` : "Preparing image previews"} className="ui-progress" role="progressbar">
          <span className={`ui-progress-fill ${!uploading ? styles.processingIndeterminate : ""}`} style={uploading ? { width: `${uploads.length ? finishedUploads / uploads.length * 100 : 0}%` } : undefined} />
        </div>
      </aside> : null}
      {imageStatus === "Needs attention" ? <p className={styles.uploadError} role="alert">Some client images could not be processed. Check the upload results or retry from Media.</p> : null}
      <Modal open={sendOpen} title="Send to client" onClose={() => { if (!sending && !busy) setSendOpen(false); }}>
        <div className={styles.deliveryBody}>
          <p><strong>{workspace.clientName}</strong><br />{workspace.clientEmail || "Add an email in the client profile to send photos."}</p>
          {gallery ? <>
            <p className={styles.help}>{gallery.photoCount} photos · Private gallery link</p>
            {gallery.allPhotosIncluded ? <p className={styles.help}>All photos in this gallery are included. The client goes straight to downloads.</p> : gallery.selectionAllowance !== null ? <p className={styles.help}>{gallery.packageName}: {gallery.selectionAllowance} included photos / {currencyAmount(gallery.extraPhotoPriceCents, gallery.selectionCurrency)} per extra photo</p> : null}
            <p className={styles.help}>Anyone with this link can view the gallery. Share it only with your client.</p>
            {!gallery.selectionReady ? <p className={styles.help}>Set the included photos and any extra photo price before sharing this gallery.</p> : <div className={styles.actions}>
              {gallery.accessPath ? <><Button disabled={busy || uploading || sending} onClick={copyLink} size="sm" type="button" variant="secondary"><Copy aria-hidden="true" size={15} />Copy client link</Button><a className={styles.openLink} href={gallery.accessPath} rel="noreferrer" target="_blank">Preview gallery <ExternalLink aria-hidden="true" size={14} /></a></> : <Button disabled={busy || uploading || sending} onClick={createLink} size="sm" type="button" variant="secondary">Create client link</Button>}
            </div>}
            {imageStatus !== "Ready" ? <p className={styles.help}>Email becomes available once all session images are ready.</p> : !workspace.canSendEmail ? <p className={styles.help}>Check the client’s email address and email setup before sending.</p> : null}
          </> : null}
          <footer className="module-modal-actions"><Button disabled={sending || busy} onClick={() => setSendOpen(false)} type="button" variant="secondary">Cancel</Button><Button disabled={!gallery?.selectionReady || sending || busy || uploading || !workspace.canSendEmail || imageStatus !== "Ready"} onClick={sendEmail} type="button"><Mail aria-hidden="true" size={15} />{sending ? "Queuing…" : "Send email"}</Button></footer>
        </div>
      </Modal>
      <section aria-label="Session photos" className={styles.galleryWorkspace}>
        <div className={styles.galleryToolbar}>
          <span className={styles.help}>{gallery ? `${gallery.photoCount} photos` : "No photos yet"}</span>
          {gallery && workspace.canManageMedia ? <form className={styles.gallerySearch} onSubmit={event => { event.preventDefault(); setPage(1); setQuery(searchDraft.trim()); }}>
            <input aria-label="Search session photos" maxLength={180} onChange={event => setSearchDraft(event.target.value)} placeholder="Search photos" type="search" value={searchDraft} />
            <Button aria-label="Search session photos" disabled={busy || uploading} size="sm" type="submit" variant="ghost"><Search aria-hidden="true" size={16} /></Button>
          </form> : null}
        </div>
        <div className={styles.galleryContent}>
        {emailNotice ? <p className={styles.help} role="status">{emailNotice}</p> : null}
        {!gallery ? <p>No photos yet. Upload this session’s photos to get started.</p> : null}
      <Modal open={creating} title="Upload session photos" onClose={() => { if (!busy) { setCreating(false); setUploads([]); } }}>
        <div className={styles.createForm}>
          <div className={styles.actions}>
            {workspace.canUpload ? <>
              <input accept={clientGalleryImageTypes.join(",")} aria-label="Photos" hidden multiple onChange={selectUploads} ref={uploadInput} type="file" />
              <Button disabled={busy} onClick={() => uploadInput.current?.click()} type="button"><Upload aria-hidden="true" size={16} />Choose files</Button>
            </> : null}
            {workspace.canManageMedia ? <AssetPicker assets={[]} canUpload={workspace.canUpload} libraryPurpose="client-gallery"
              title="Choose from Media" triggerClassName="ui-button ui-button-secondary" confirmLabel="Add photos"
              maxSelection={clientGalleryUploadBatchMaxFiles} onSelectAssets={addSelected} onUploadRequest={() => uploadInput.current?.click()}>
              <ImagePlus aria-hidden="true" size={16} />Choose from Media
            </AssetPicker> : null}
          </div>
          {workspace.canUpload ? <p className={styles.help}>Up to 100 JPG, PNG, WebP or GIF photos. 25 MiB per photo, 250 MiB per batch.</p> : null}
          {uploads.length ? <>
            <ul className={styles.uploadList}>{uploads.map(({ file, error }, index) => <li key={index}><span className={styles.uploadFilename}>{file.name}</span>{error ? <small className={styles.uploadError}>{error}</small> : null}</li>)}</ul>
            <footer className="module-modal-actions">
              <Button disabled={busy} onClick={() => { setCreating(false); setUploads([]); }} type="button" variant="secondary">Cancel</Button>
              <Button disabled={busy || !uploads.some(row => row.status === "ready")} onClick={saveUploads} type="button">{busy ? "Saving…" : "Save photos"}</Button>
            </footer>
          </> : null}
        </div>
      </Modal>

      {gallery && !creating ? <>
        {gallery.description ? <p>{gallery.description}</p> : null}
        {workspace.galleries.length > 1 ? <div className={styles.galleryToolbar}>
          <label className={styles.field}><span>Photo collection</span><select disabled={busy || uploading || sending} onChange={(event) => { setGalleryId(event.target.value); setEmailNotice(""); setSendRequestId(crypto.randomUUID()); resetBrowse(); setUploads([]); if (uploadInput.current) uploadInput.current.value = ""; }} value={galleryId}>{workspace.galleries.map((item) => <option key={item.id} value={item.id}>{item.title} · {item.photoCount} photos</option>)}</select></label>
          <span className="ui-badge">Private</span>
        </div> : null}
        {workspace.canManageMedia ? photoGrid : null}
      </> : null}

        {!creating && uploads.length ? <details aria-label="Upload results" className={styles.uploadSection} open={uploading || uploads.some(row => row.status === "failed")}>
          <summary>{uploading ? "Images processing…" : `${uploads.filter(row => row.status === "done").length} of ${uploads.length} photos uploaded`}</summary>
          <ul aria-live="polite" className={styles.uploadList}>{uploads.map((row, index) => <li key={`${row.file.name}-${index}`}><span className={styles.uploadFilename}>{row.file.name}</span><span>{row.status === "done" ? <><Check aria-hidden="true" size={14} /> Ready</> : row.status === "uploading" ? "Images processing…" : row.status === "failed" ? "Needs attention" : "Queued"}</span>{row.error ? <small className={styles.uploadError}>{row.error}</small> : null}</li>)}</ul>
          {uploading ? <Button onClick={() => { stopUpload.current = true; }} size="sm" type="button" variant="secondary">Stop after this photo</Button> : <Button onClick={() => setUploads([])} size="sm" type="button" variant="ghost">Clear file list</Button>}
        </details> : null}
        </div>
      </section>
      <Dialog aria-label="Photo preview" className={styles.fullscreen} fullScreen open={previewIndex !== null} onClose={() => setPreviewIndex(null)}>
        {previewIndex !== null ? <>
          <header className={styles.viewerHeader}>
            <span className={styles.viewerName} title={previewPhoto?.filename}>{previewPhoto?.filename || "Photo preview"}</span>
            <div className={styles.viewerActions}>
              {previewPhoto ? <ButtonAnchor aria-label="Download photo" download={previewPhoto.filename} href={previewPhoto.downloadUrl} size="sm" variant="ghost"><Download aria-hidden="true" size={18} /></ButtonAnchor> : null}
              <Button aria-label="Send session to client" disabled={busy || uploading || sending || imageStatus !== "Ready"} onClick={() => { setPreviewIndex(null); setSendOpen(true); }} size="sm" type="button" variant="ghost"><Mail aria-hidden="true" size={18} /></Button>
              <Button aria-label="Close photo preview" onClick={() => setPreviewIndex(null)} size="sm" type="button" variant="ghost"><X aria-hidden="true" size={20} /></Button>
            </div>
          </header>
          <div aria-busy={previewLoading && !previewError} className={styles.viewerImage}>{previewError ? <p role="alert">{previewError}</p> : previewPhoto ? <><Image alt={previewPhoto.alt} height={1600} key={previewPhoto.id} onLoad={() => { setLoadedPreviewId(previewPhoto.id); setFailedPreviewId(""); }} onError={() => setFailedPreviewId(previewPhoto.id)} src={previewPhoto.previewUrl} unoptimized width={2000} />{failedPreviewId === previewPhoto.id ? <p role="alert">Photo could not load. Close the viewer and try again.</p> : loadedPreviewId !== previewPhoto.id ? <p role="status">Loading photo…</p> : null}</> : <p role="status">Loading photo…</p>}</div>
          <footer className={styles.viewerFooter}>
            <Button aria-label="Previous photo" disabled={previewIndex === 0} onClick={() => setPreviewIndex(index => Math.max(0, (index || 0) - 1))} size="sm" type="button" variant="ghost"><ChevronLeft aria-hidden="true" size={22} /></Button>
            <span>{(previewIndex || 0) + 1} / {previewPhotos.total}</span>
            <Button aria-label="Next photo" disabled={previewIndex >= previewPhotos.total - 1} onClick={() => setPreviewIndex(index => Math.min(previewPhotos.total - 1, (index || 0) + 1))} size="sm" type="button" variant="ghost"><ChevronRight aria-hidden="true" size={22} /></Button>
          </footer>
        </> : null}
      </Dialog>
    </div>
  );
}
