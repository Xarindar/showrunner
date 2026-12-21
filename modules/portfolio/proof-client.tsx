"use client";

import Image from "next/image";
import { flushSync } from "react-dom";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, CircleHelp, Download, Share2, Maximize, Pause, Play, X, ImageOff, LoaderCircle, Printer, RefreshCw } from "lucide-react";
import { PhotoImage } from "@/components/public/photo-image";
import { Button, ButtonAnchor } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Modal } from "@/components/ui/modal";
import { desktopGalleryMedia, galleryIntroLimit, mobileIntroLimit } from "@/lib/portfolio/proof-images";
import type { ProofSelectionView } from "@/lib/portfolio/purchases";
import styles from "./proof-client.module.css";
import { guideInstructionId, ProofTutorialHint, ProofTutorialIntro, type GuideStep } from "./proof-tutorial";
import { GalleryPrintPicker } from "@/modules/prints/gallery-print-picker";
import type { GalleryPrintView } from "@/lib/prints/store";

function money(cents: number, currency: string) {
  return new Intl.NumberFormat("en", { style: "currency", currency }).format(cents / 100);
}

function photoLabel(item: ProofSelectionView["items"][number], index: number) {
  return item.title || `Photo ${index + 1}`;
}

function checkoutDestination(value: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value, window.location.origin);
    return url.protocol === "https:" || url.origin === window.location.origin ? url.href : null;
  } catch {
    return null;
  }
}

function DeliveryPhotoStrips({ photos }: { photos: string[] }) {
  const [paused, setPaused] = useState(false);
  return <>
    <div className={styles.deliveryBackdrop} data-paused={paused} aria-hidden="true">
      {photos.length === 1 ? (
        <PhotoImage src={photos[0]} alt="" decoding="async" referrerPolicy="no-referrer" draggable={false} />
      ) : [0, 1].map(row => {
        const offset = row * Math.ceil(photos.length / 2);
        const strip = Array.from({ length: 4 }, (_, index) => photos[(offset + index) % photos.length]);
        return <div className={styles.deliveryStrip} key={row}>
          {[...strip, ...strip].map((src, index) => <PhotoImage key={index} src={src}
            alt="" decoding="async" referrerPolicy="no-referrer" draggable={false} />)}
        </div>;
      })}
    </div>
    {photos.length > 1 && <button type="button" className={`${styles.motionToggle} ${styles.deliveryMotionToggle}`}
      aria-label={paused ? "Resume photo motion" : "Pause photo motion"} onClick={() => setPaused(value => !value)}>
      {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
    </button>}
  </>;
}

export function ProofClient({ initialView, token, prints, printShopHref, brand = { name: "Photography", logoUrl: "" } }: { initialView: ProofSelectionView; token: string; prints?: GalleryPrintView | null; printShopHref?: string; brand?: { name: string; logoUrl: string; theme?: "jazzr" } }) {
  const [view, setView] = useState(initialView);
  const [printMode, setPrintMode] = useState(false);
  const [selection, setSelection] = useState<string[]>(initialView.purchase?.selectedItemIds || []);
  const [helpOpen, setHelpOpen] = useState(false);
  const [tutorial, setTutorial] = useState<"welcome" | "package" | GuideStep | null>();
  const [introReady, setIntroReady] = useState(false);
  const showIntro = useCallback(() => setIntroReady(true), []);
  const [compactHeader, setCompactHeader] = useState(false);
  const [filter, setFilter] = useState<"all" | "selected">("all");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingExtraId, setPendingExtraId] = useState<string | null>(null);
  const [extrasConsentVersion, setExtrasConsentVersion] = useState<string | null>(null);
  const [reviewedTermsVersion, setReviewedTermsVersion] = useState(initialView.termsVersion);
  const [submitting, setSubmitting] = useState(false);
  const [openingPrintShop, setOpeningPrintShop] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [shareText, setShareText] = useState("");
  const [shareNotice, setShareNotice] = useState("");
  const [failedImages, setFailedImages] = useState<string[]>([]);
  const swipeStart = useRef<{ x: number; y: number } | null>(null);
  const swiped = useRef(false);
  const closingPreview = useRef(false);
  const submitLock = useRef(false);
  const refreshLock = useRef(false);
  const headerBrand = useRef<HTMLDivElement>(null);
  const tutorialTile = useRef<HTMLButtonElement>(null);
  const tutorialExpand = useRef<HTMLButtonElement>(null);
  const tutorialClose = useRef<HTMLButtonElement>(null);
  const tutorialCount = useRef<HTMLDivElement>(null);
  const tutorialHelp = useRef<HTMLButtonElement>(null);
  const endpoint = `/api/portfolio/proofs/${encodeURIComponent(token)}`;
  const purchase = view.purchase;
  const bundle = purchase?.bundle;
  const archiveState = bundle?.state;
  const bundleRequested = useRef(false);
  const deliveryHeading = useRef<HTMLHeadingElement>(null);
  const locked = Boolean(purchase);
  const canRetryCheckout = Boolean(purchase?.canRetryCheckout && ["PENDING", "FAILED", "BLOCKED"].includes(purchase.status));
  const selectedIds = purchase?.selectedItemIds || selection;
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  const includedCount = purchase?.includedCount ?? view.includedCount;
  const jazzrProof = brand.theme === "jazzr";
  const requiredCount = jazzrProof ? Math.min(includedCount, view.items.filter(item => !failedImages.includes(item.id)).length) : includedCount;
  const extraPrice = purchase?.extraImagePriceCents ?? view.extraImagePriceCents;
  const extraCount = purchase?.extraCount ?? Math.max(0, selection.length - includedCount);
  const remainingCount = Math.max(0, requiredCount - selectedIds.length);
  const total = purchase?.totalCents ?? extraCount * extraPrice;
  const currency = purchase?.currency || view.currency;
  const previewIndex = view.items.findIndex((item) => item.id === previewId);
  const preview = view.items[previewIndex];
  const readyToConfirm = selectedIds.length > 0 && (!jazzrProof || remainingCount === 0);
  const shownProgress = requiredCount ? Math.min(1, selectedIds.length / requiredCount) : Number(readyToConfirm);
  const displayed = view.items.map((item, index) => ({ item, index }))
    .filter(({ item }) => filter === "all" || selected.has(item.id));
  const canShowTutorial = jazzrProof && !locked && !unavailable && view.items.length > 0;
  const tutorialKey = `portfolio:proof-tutorial:${view.gallery.id}`;
  const introStep = tutorial === "welcome" || tutorial === "package" ? tutorial : null;
  const preparingIntro = canShowTutorial && (tutorial === undefined || (introStep !== null && !introReady));
  const guideStep = tutorial === "welcome" || tutorial === "package" ? null : tutorial ?? null;
  const guidePhoto = guideStep && (view.items.find(item => !failedImages.includes(item.id) && !selected.has(item.id))
    ?? view.items.find(item => !failedImages.includes(item.id)));
  const needsSample = guideStep === "select" || guideStep === "unselect" || guideStep === "expand";
  const currentHint = guideStep && !printMode ? (needsSample && !guidePhoto ? "count" : guideStep) : null;
  const guideTarget = currentHint === "expand" ? tutorialExpand : currentHint === "close" ? tutorialClose :
    currentHint === "count" ? tutorialCount : currentHint === "help" ? tutorialHelp : tutorialTile;

  useEffect(() => {
    if (!canShowTutorial) return;
    const frame = requestAnimationFrame(() => {
      try {
        if (localStorage.getItem(tutorialKey)) { setTutorial(null); return; }
      } catch { /* The tutorial is still available when browser storage is blocked. */ }
      setTutorial("welcome");
    });
    return () => cancelAnimationFrame(frame);
  }, [canShowTutorial, tutorialKey]);

  function finishTutorial() {
    setTutorial(null);
    if (guideStep === "close" && previewId) closePreview();
    try {
      localStorage.setItem(tutorialKey, "1");
    } catch { /* Finish this visit even when storage is blocked. */ }
  }

  function startGuide() {
    window.scrollTo({ top: 0, behavior: "instant" });
    setTutorial(view.items.some(item => !failedImages.includes(item.id)) ? "select" : "count");
  }

  useEffect(() => {
    if (locked || unavailable) return;
    const syncHeader = () => {
      const scrollY = window.scrollY;
      setCompactHeader(compact => scrollY > (compact ? 24 : 72));
    };
    window.addEventListener("scroll", syncHeader, { passive: true });
    syncHeader();
    return () => window.removeEventListener("scroll", syncHeader);
  }, [locked, unavailable]);

  useEffect(() => {
    // Preserve Next's history state; only gallery layers add entries, not each photo.
    window.history.replaceState({ ...window.history.state, proofGallery: { id: initialView.gallery.id, filter: "all", previewId: null } }, "");
    const restore = (event: PopStateEvent) => {
      closingPreview.current = false;
      const state = event.state?.proofGallery;
      const sameGallery = state?.id === initialView.gallery.id;
      setFilter(!jazzrProof && sameGallery && state.filter === "selected" ? "selected" : "all");
      const restoredPreview = sameGallery && typeof state.previewId === "string" ? state.previewId : null;
      setPreviewId(restoredPreview);
      if (!restoredPreview) setTutorial(current => current === "close" ? "count" : current);
      setPendingExtraId(null);
      setConfirmOpen(false);
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, [initialView.gallery.id, jazzrProof]);

  function openPreview(id: string) {
    if (guideStep) {
      if (guideStep !== "expand" || guidePhoto?.id !== id) return;
      setTutorial("close");
    }
    window.history.pushState({ ...window.history.state, proofGallery: { id: view.gallery.id, filter, previewId: id } }, "");
    setPreviewId(id);
  }

  function closePreview() {
    if (closingPreview.current) return;
    closingPreview.current = true;
    window.history.back();
  }

  function changeFilter(next: "all" | "selected") {
    if (next === filter) return;
    if (next === "all") window.history.back();
    else {
      window.history.pushState({ ...window.history.state, proofGallery: { id: view.gallery.id, filter: next, previewId: null } }, "");
      setFilter(next);
    }
  }

  const refresh = useCallback(async (silent = false) => {
    if (refreshLock.current) return null;
    refreshLock.current = true;
    if (!silent) { setRefreshing(true); setError(""); setNotice(""); }
    try {
      const response = await fetch(endpoint, { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(15000) });
      if (response.status === 404 || response.status === 403) {
        setUnavailable(true);
        setConfirmOpen(false);
        setPreviewId(null);
        return null;
      }
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "We couldn’t check your selection. Try again.");
      const latest = result as ProofSelectionView;
      setView(latest);
      if (latest.purchase) setSelection(latest.purchase.selectedItemIds);
      else {
        const availableIds = new Set(latest.items.map((item) => item.id));
        // Only draft choices can be reconciled. A finalized purchase keeps its
        // immutable IDs even if an original later becomes unavailable.
        setSelection((current) => current.filter((id) => availableIds.has(id)));
        if (selection.some((id) => !availableIds.has(id))) {
          setNotice("Some previously selected proofs are no longer available and have been removed. Please review your selection.");
        }
      }
      if (!silent && latest.purchase) setNotice(latest.purchase.status === "PENDING" ? "Payment is still awaiting confirmation. Your selection is saved." : "Your selection is up to date.");
      return latest;
    } catch (cause) {
      if (!silent) setError(cause instanceof Error && cause.name !== "TimeoutError" ? cause.message : "We couldn’t reach the gallery. Check your connection and try again.");
      return null;
    } finally {
      refreshLock.current = false;
      setRefreshing(false);
    }
  }, [endpoint, selection]);

  // Returning from hosted checkout or bfcache always asks the server. A return
  // URL or query-string payment flag is never evidence of payment.
  useEffect(() => {
    const update = () => { if (document.visibilityState === "visible") void refresh(true); };
    const pageShow = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      setOpeningPrintShop(false);
      void refresh(true);
    };
    document.addEventListener("visibilitychange", update);
    window.addEventListener("pageshow", pageShow);
    return () => {
      document.removeEventListener("visibilitychange", update);
      window.removeEventListener("pageshow", pageShow);
    };
  }, [refresh]);

  useEffect(() => {
    if (purchase?.status !== "PENDING" || unavailable) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(true); }, 15000);
    return () => window.clearInterval(timer);
  }, [purchase?.status, refresh, unavailable]);

  const prepareBundle = useCallback(async (retry = false) => {
    setError("");
    try {
      const response = await fetch(`${endpoint}/bundle${retry ? "?retry=1" : ""}`, {
        method: "POST", headers: { "X-Proof-Request": "1" }, signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) throw new Error(await response.text());
      await refresh(true);
    } catch (cause) {
      setError(cause instanceof Error && cause.name !== "TimeoutError" ? cause.message : "We couldn’t start the ZIP. Try again.");
    }
  }, [endpoint, refresh]);

  useEffect(() => {
    if (bundle?.state !== "NEW" || bundleRequested.current || unavailable) return;
    bundleRequested.current = true;
    void Promise.resolve().then(() => prepareBundle());
  }, [bundle?.state, prepareBundle, unavailable]);

  useEffect(() => {
    if (!archiveState || !["NEW", "QUEUED", "BUILDING"].includes(archiveState) || unavailable) return;
    const timer = window.setInterval(() => { if (document.visibilityState === "visible") void refresh(true); }, 4000);
    return () => window.clearInterval(timer);
  }, [archiveState, refresh, unavailable]);

  useEffect(() => {
    if (locked && !initialView.purchase) deliveryHeading.current?.focus();
  }, [locked, initialView.purchase]);

  async function shareGallery() {
    const text = `Hey, the pictures from ${brand.name} are ready! Check them out here!`;
    const url = new URL(`/proofs/${encodeURIComponent(token)}`, window.location.origin).href;
    const message = `${text} ${url}`;
    setShareNotice("");
    try {
      if (navigator.share) {
        await navigator.share({ text, url });
        return;
      }
    } catch (cause) {
      if (cause instanceof DOMException && cause.name === "AbortError") return;
    }
    try {
      await navigator.clipboard.writeText(message);
      setShareNotice("Message and link copied.");
    } catch {
      setShareText(message);
    }
  }

  function introPhotoUrls(limit: number) {
    return view.items.slice(0, limit).map(item => proofUrl(item.id, "INTRO"));
  }

  function proofUrl(itemId: string, variant: "CARD" | "THUMBNAIL" | "DESKTOP" | "INTRO" = "CARD") {
    return `/api/portfolio/galleries/${encodeURIComponent(view.gallery.slug)}/media/${encodeURIComponent(itemId)}?access=${encodeURIComponent(token)}&variant=${variant}`;
  }

  function toggle(itemId: string) {
    if (locked || submitting || closingPreview.current || failedImages.includes(itemId)) return;
    if (guideStep) {
      if (guidePhoto?.id !== itemId) return;
      if (guideStep === "select") setTutorial("unselect");
      else if (guideStep === "unselect") setTutorial("expand");
      return;
    }
    if (!selected.has(itemId) && selection.length >= includedCount && extrasConsentVersion !== view.termsVersion) {
      setPendingExtraId(itemId);
      return;
    }
    setSelection(current => current.includes(itemId) ? current.filter(id => id !== itemId) : [...current, itemId]);
    setError("");
    setNotice("");
    if (previewId === itemId) closePreview();
  }

  function acceptExtras() {
    if (!pendingExtraId || locked || submitting) return;
    if (view.items.some(item => item.id === pendingExtraId) && !failedImages.includes(pendingExtraId)) {
      setExtrasConsentVersion(view.termsVersion);
      setSelection(current => current.includes(pendingExtraId) ? current : [...current, pendingExtraId]);
      setError(""); setNotice("");
      if (previewId === pendingExtraId) closePreview();
    }
    setPendingExtraId(null);
  }

  function closeConfirm() {
    if (submitLock.current) return;
    setConfirmOpen(false);
  }

  async function finalize() {
    if (submitLock.current || openingPrintShop || (purchase ? !canRetryCheckout : !confirmOpen || !readyToConfirm)) return;
    submitLock.current = true;
    setSubmitting(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", "X-Proof-Request": "1", ...(!purchase && printShopHref ? { "X-Gallery-Shop": "1" } : {}) },
        body: JSON.stringify({ itemIds: selectedIds, expectedTermsVersion: purchase ? view.termsVersion : reviewedTermsVersion }),
        signal: AbortSignal.timeout(45000)
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 404 || response.status === 403) setUnavailable(true);
        throw new Error(result.error || "We couldn’t finalize your selection. Please try again.");
      }
      if (!purchase && printShopHref && result.shop === true) {
        flushSync(() => {
          setConfirmOpen(false);
          setOpeningPrintShop(true);
        });
        try { sessionStorage.setItem("portfolio:proof-return", `/proofs/${encodeURIComponent(token)}`); } catch { /* Private links also work directly. */ }
        window.location.assign(printShopHref);
        return;
      }
      setConfirmOpen(false);
      const latest = await refresh(true);
      const destination = checkoutDestination(result.checkoutUrl);
      if (destination && result.status === "PENDING" && latest?.purchase?.status === "PENDING") {
        try {
          // Kept only in this tab; never send the gallery capability to the
          // payment provider in its return URL, metadata, or referrer.
          sessionStorage.setItem("portfolio:proof-return", `/proofs/${encodeURIComponent(token)}`);
        } catch { /* The original private link still works if browser storage is unavailable. */ }
        window.location.assign(destination);
      } else if (latest?.purchase?.status === "RELEASED") {
        setNotice("");
      } else {
        setNotice("Your selection is saved.");
      }
    } catch (cause) {
      setOpeningPrintShop(false);
      // A timed-out response can still have finalized server-side. Reconcile
      // before allowing another attempt; the service also enforces idempotency.
      const latest = await refresh(true);
      if (latest?.purchase) setConfirmOpen(false);
      else if (latest) setReviewedTermsVersion(latest.termsVersion);
      setError(cause instanceof Error && cause.name !== "TimeoutError" ? cause.message : "The request took too long. Check your saved selection before trying again.");
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  }

  const navigatePreview = useCallback((direction: number) => {
    if (guideStep === "close") return;
    const index = view.items.findIndex(item => item.id === previewId);
    const nextId = view.items[(index + direction + view.items.length) % view.items.length]?.id || null;
    window.history.replaceState({ ...window.history.state, proofGallery: { id: view.gallery.id, filter, previewId: nextId } }, "");
    setPreviewId(nextId);
  }, [view.items, view.gallery.id, filter, previewId, guideStep]);

  useEffect(() => {
    if (!previewId || confirmOpen || pendingExtraId) return;
    const key = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") { event.preventDefault(); navigatePreview(event.key === "ArrowRight" ? 1 : -1); }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [previewId, confirmOpen, pendingExtraId, navigatePreview]);

  if (unavailable) {
    return <main className={styles.unavailable}><h1>This proof link is unavailable</h1><p>It may have expired or been replaced. Ask your photographer for a new private link.</p></main>;
  }

  if (purchase) {
    const ready = bundle?.state === "READY";
    const jazzrDelivery = brand.theme === "jazzr";
    const released = purchase.status === "RELEASED";
    const printShop = released && printShopHref ? <ButtonAnchor onClick={() => {
      try { sessionStorage.setItem("portfolio:proof-return", `/proofs/${encodeURIComponent(token)}`); } catch { /* Use the original link instead. */ }
    }} href={printShopHref} referrerPolicy="no-referrer" variant="secondary">
      <Printer size={17} aria-hidden="true" /> Print Shop
    </ButtonAnchor> : null;
    const preparing = Boolean(bundle && ["NEW", "QUEUED", "BUILDING"].includes(bundle.state) && !error);
    const title = ready ? "Your photos are ready" : preparing ? "Preparing your photos" :
      released ? (bundle ? "We couldn’t prepare your ZIP" : "Download unavailable") :
      purchase.status === "PENDING" ? "Awaiting payment confirmation" :
      purchase.status === "EXPIRED" ? "Download window expired" :
      purchase.status === "REFUNDED" ? "Payment refunded" : canRetryCheckout ? "Payment needs attention" : "Download unavailable";
    const count = purchase.selectedItemIds.length;
    const previewPhotos = jazzrDelivery && released && bundle
      ? introPhotoUrls(mobileIntroLimit) : [];
    const hasPhotoBackdrop = previewPhotos.length > 0;
    const size = bundle?.sizeBytes == null ? "" : new Intl.NumberFormat("en", { maximumFractionDigits: 1, style: "unit", unitDisplay: "narrow",
      unit: bundle.sizeBytes >= 1e9 ? "gigabyte" : "megabyte" }).format(bundle.sizeBytes / (bundle.sizeBytes >= 1e9 ? 1e9 : 1e6));
    const photoCount = `${count} ${count === 1 ? "photo" : "photos"}`;
    const downloadDetails = `${photoCount}${ready ? ` · ZIP${size ? ` · ${size}` : ""}` : ""}`;
    const actions = <div className={`${styles.handoffActions} ${ready ? styles.readyActions : ""}`}>
      {ready ? <>
        <ButtonAnchor download href={`${endpoint}/bundle`} referrerPolicy="no-referrer"><Download size={17} aria-hidden="true" /> {jazzrDelivery ? `Download ${photoCount}` : "Download photos"}</ButtonAnchor>
        <Button onClick={() => void shareGallery()} type="button" variant="secondary"><Share2 size={17} aria-hidden="true" /> {jazzrDelivery ? "Share" : "Share gallery link"}</Button>
        {printShop}
      </> : <>
        {released && bundle && !preparing && <Button onClick={() => void prepareBundle(true)} type="button">Retry preparation</Button>}
        {canRetryCheckout && <Button disabled={submitting} onClick={() => void finalize()} type="button">{submitting ? "Checking checkout…" : "Resume or renew checkout"}</Button>}
        <Button disabled={refreshing || submitting} onClick={() => void refresh()} type="button" variant="secondary"><RefreshCw size={15} aria-hidden="true" />{refreshing ? "Checking…" : "Refresh status"}</Button>
        {printShop}
      </>}
    </div>;
    const shareFeedback = <>
      {shareNotice && <p className={styles.deliveryTip} role="status">{shareNotice}</p>}
      {shareText && <label className={styles.copyMessage}>Copy this message to share your photos. Anyone with the link can access them until it expires.
        <textarea readOnly rows={3} value={shareText} onFocus={event => event.currentTarget.select()} />
      </label>}
    </>;
    return <main className={`${styles.page} ${styles.deliveryPage} ${jazzrDelivery ? styles.jazzrDelivery : ""}${hasPhotoBackdrop ? ` ${styles.photoDeliveryPage}` : ""}`}>
      {(!jazzrDelivery || !released) && <header className={styles.header}>
        <div className={styles.brand}>{brand.logoUrl ? <Image alt={brand.name} height={70} width={280} src={brand.logoUrl} unoptimized referrerPolicy="no-referrer" /> : <span>{jazzrDelivery ? "Jazzr" : brand.name}</span>}</div>
        {jazzrDelivery && <nav aria-label="Selection progress" className={styles.selectionSteps}>
          <span>Photos</span>
          {printShopHref && <span>Prints</span>}
          <span aria-current="step">Delivery</span>
        </nav>}
      </header>}
      {prints ? <GalleryPrintPicker initialView={prints} token={token} /> : null}
      <section className={`${styles.handoff}${hasPhotoBackdrop ? ` ${styles.photoDelivery}` : ""}`} aria-labelledby="delivery-heading">
        {hasPhotoBackdrop && <DeliveryPhotoStrips photos={previewPhotos} />}
        <div className={styles.deliveryContent}>
          <div aria-live="polite" aria-atomic="true">
            <h1 id="delivery-heading" ref={deliveryHeading} tabIndex={-1}>{title}</h1>
            {!ready && <p>{
              preparing ? "We’re packing your selected originals into one ZIP. You can close this page and come back to the same link." :
              released && bundle ? "Your selection is saved. Try preparing the ZIP again." :
              purchase.status === "PENDING" ? "Your selection is saved. We’ll prepare your ZIP as soon as payment is verified. You can return to this link later." :
              canRetryCheckout ? "Your selection is saved. Resume checkout to complete payment for the same photos." :
              purchase.status === "EXPIRED" ? "Your 14-day download window has ended. Contact your photographer for help." :
              "If this persists, contact your photographer."}</p>}
          </div>
          {ready && <p>Download by <time dateTime={purchase.downloadExpiresAt}>{purchase.downloadExpiresLabel}</time>.</p>}
          {!(jazzrDelivery && ready) && <div className={styles.handoffDetails}>
            <strong>{view.gallery.title}</strong><span>{downloadDetails}</span>
          </div>}
          {preparing && <div className={styles.archiveProgress} aria-hidden="true" />}
          {error && <p className={styles.error} role="alert">{error}</p>}
          {actions}
          {shareFeedback}
        </div>
      </section>
    </main>;
  }

  return (
    <main className={`${styles.page}${jazzrProof ? ` ${styles.jazzrProof}` : ""}`}>
      {preparingIntro ? <div className={`${styles.introScreen} ${styles.introLoading}`} role="status" aria-label="Loading gallery">
        <span className={styles.wordmark}>Jazzr</span>
      </div> : <>
      <header style={printMode ? { display: "none" } : undefined} className={`${styles.header} ${compactHeader ? styles.compactHeader : ""}`}>
        <div ref={headerBrand} className={styles.brand}>{brand.logoUrl ? <Image alt={brand.name} height={70} width={280} src={brand.logoUrl} unoptimized referrerPolicy="no-referrer" /> : <span>{jazzrProof ? "Jazzr" : brand.name}</span>}</div>
        <h1 className={styles.srOnly}>{view.gallery.title}</h1>
        {jazzrProof && <>
          <nav aria-label="Selection progress" className={styles.selectionSteps}>
            <span aria-current={openingPrintShop ? undefined : "step"}>Photos</span>
            {printShopHref && <span aria-current={openingPrintShop ? "step" : undefined}>Prints</span>}
            <span>Delivery</span>
          </nav>
          {canShowTutorial && <button type="button" aria-label="How to choose" ref={tutorialHelp}
            aria-describedby={guideStep === "help" ? guideInstructionId : undefined}
            disabled={Boolean(guideStep && guideStep !== "help")} className={styles.helpButton}
            onClick={guideStep === "help" ? finishTutorial : startGuide}><CircleHelp size={17} aria-hidden="true" /></button>}
        </>}
      </header>

      {prints && !printMode ? <nav className={styles.printNavigation} aria-label="Gallery choices"><button type="button" aria-pressed={!printMode} onClick={() => setPrintMode(false)}>Digital photos</button><button type="button" aria-pressed={printMode} onClick={() => setPrintMode(true)}>Print Shop</button></nav> : null}
      {prints ? <div hidden={!printMode}><GalleryPrintPicker initialView={prints} token={token} onExit={() => setPrintMode(false)} /></div> : null}
      <div hidden={printMode}>
      <div className={styles.workspace}>
        <section aria-label="Photo proofs" className={styles.photos} inert={openingPrintShop}>
          {!jazzrProof && <div className={styles.galleryToolbar}>
            <div aria-label="Show photos" className={styles.filters}>
              <button aria-pressed={filter === "all"} onClick={() => changeFilter("all")} type="button">All photos <span>{view.items.length}</span></button>
              <button aria-pressed={filter === "selected"} onClick={() => changeFilter("selected")} type="button">Selected <span>{selectedIds.length}</span></button>
            </div>
            <div className={styles.galleryHelp}><span className={styles.proofNotice}>{view.gallery.title}</span>{!locked && view.items.length > 0 ? <button aria-expanded={helpOpen} className={styles.helpButton} onClick={() => setHelpOpen(open => !open)} type="button">How to choose</button> : null}</div>
          </div>}
          {!jazzrProof && helpOpen && view.items.length > 0 ? <aside aria-label="How to choose photos" className={styles.helpTip} role="note">
            <p>Tap a photo to select it. Tap again to remove it from your selection. Use the expand icon for a full-screen preview. We’ll ask before adding paid extras.</p>
            <button aria-label="Dismiss instructions" className={styles.helpButton} onClick={() => setHelpOpen(false)} type="button"><X aria-hidden="true" size={18} /></button>
          </aside> : null}
          {displayed.length ? (
            <div className={styles.grid}>
              {displayed.map(({ item, index }) => {
                const label = jazzrProof ? `Photo ${index + 1}` : photoLabel(item, index);
                const failed = failedImages.includes(item.id);
                const trainingTile = guidePhoto?.id === item.id;
                const trainingTap = trainingTile && (guideStep === "select" || guideStep === "unselect");
                const trainingPreview = trainingTile && guideStep === "expand";
                const isSelected = trainingTap ? guideStep === "unselect" : selected.has(item.id);
                return (
                  <figure className={styles.photo} key={item.id}>
                    <div className={styles.photoFrame} onContextMenu={event => event.preventDefault()} onCopy={event => event.preventDefault()}>
                      <button aria-label={label} aria-pressed={isSelected} aria-describedby={trainingTap ? guideInstructionId : undefined}
                        className={styles.photoSelect} disabled={failed || submitting || Boolean(guideStep && !trainingTap)}
                        onClick={() => toggle(item.id)} ref={trainingTap ? tutorialTile : undefined} type="button">
                        <PhotoImage alt={item.altText || label} width={item.width} height={item.height}
                          decoding="async" draggable={false} loading={index < 8 ? "eager" : "lazy"}
                          onUnavailable={() => setFailedImages(ids => ids.includes(item.id) ? ids : [...ids, item.id])}
                          referrerPolicy="no-referrer" src={proofUrl(item.id, "THUMBNAIL")}
                          desktop={jazzrProof ? { media: desktopGalleryMedia, srcSet: proofUrl(item.id, "DESKTOP") } : undefined}
                          fallback={<><ImageOff size={22} aria-hidden="true" />Photo unavailable</>} />
                        {isSelected && <span className={styles.selectionMark} aria-hidden="true"><Check size={17} strokeWidth={3} /></span>}
                      </button>
                      {!failed && <button aria-label={`View larger proof of ${label}`} aria-haspopup="dialog" className={styles.photoOpen}
                        aria-describedby={trainingPreview ? guideInstructionId : undefined} disabled={Boolean(guideStep && !trainingPreview)}
                        onClick={() => openPreview(item.id)} ref={trainingPreview ? tutorialExpand : undefined} type="button">
                        <Maximize size={15} strokeWidth={1.65} aria-hidden="true" />
                      </button>}
                    </div>
                  </figure>
                );
              })}
            </div>
          ) : <p className={styles.empty}>{view.items.length ? "No photos selected yet. Open All photos to choose your favorites." : "Your photographer hasn’t added any proofs yet. Please check back later."}</p>}
        </section>

        <aside aria-label="Selection summary" className={styles.summary}>
          {openingPrintShop ? <div className={styles.selectionProgress} role="status">Opening Print Shop…</div>
          : jazzrProof ? <div className={styles.selectionProgress} data-ready={readyToConfirm} ref={tutorialCount}>
            <span className={styles.selectionFill} style={{ transform: `scaleX(${shownProgress})` }} aria-hidden="true" />
            {readyToConfirm ? <Button disabled={submitting || Boolean(guideStep)} type="button" onClick={() => {
              setReviewedTermsVersion(view.termsVersion);
              setConfirmOpen(true);
            }}>Continue</Button>
              : <div role="progressbar" aria-label="Download selection" aria-valuenow={Math.min(selectedIds.length, requiredCount)}
                aria-valuemax={Math.max(1, requiredCount)}>{remainingCount ? `Choose ${remainingCount} more ${remainingCount === 1 ? "photo" : "photos"}` : "Choose photos"}</div>}
          </div> : <>
            <div aria-live="polite" aria-atomic="true"><strong>Select {remainingCount} {remainingCount === 1 ? "Photo" : "Photos"}</strong></div>
            <Button disabled={!selectedIds.length || submitting} onClick={() => { setReviewedTermsVersion(view.termsVersion); setConfirmOpen(true); }} type="button">{extraCount ? `Review cart · ${money(total, currency)}` : "Next"}</Button>
          </>}
          {error && !confirmOpen ? <p className={styles.error} role="alert">{error}</p> : null}
          {notice ? <p className={styles.notice} role="status">{notice}</p> : null}
        </aside>
      </div>
      </div>

      </>}
      {canShowTutorial && <ProofTutorialIntro step={introStep} headerBrand={headerBrand} ready={introReady} onReady={showIntro}
        photos={introStep ? introPhotoUrls(galleryIntroLimit) : []}
        includedCount={includedCount} extraPrice={view.items.length > includedCount ? money(extraPrice, currency) : null}
        canOrderPrints={Boolean(printShopHref)} onAdvance={introStep === "welcome" ? () => setTutorial("package") : startGuide} />}
      {currentHint && currentHint !== "close" && <ProofTutorialHint key={currentHint} step={currentHint} target={guideTarget} readyToConfirm={readyToConfirm}
        onSkip={finishTutorial} onNext={currentHint === "count" ? () => setTutorial("help") : finishTutorial} />}

      <Modal className={styles.confirmDialog} onClose={closeConfirm} open={confirmOpen} title={jazzrProof ? "Confirm Selections?" : "Finalize Selections?"}>
        <div className={styles.confirmBody}>
          <p>{jazzrProof ? "After you confirm your photo selections, you won’t be able to change them." : "After you finalize your pics, you won’t be able to make changes."}</p>
          {printShopHref && <p>Next, you can order prints or continue to your digital photos.</p>}
          {extraCount > 0 && <p>You’ll pay <strong>{money(total, currency)}</strong> for {extraCount} extra {extraCount === 1 ? "photo" : "photos"} at checkout.</p>}
          {error ? <p className={styles.error} role="alert">{error}</p> : null}
          <div className={styles.confirmActions}>
            <Button disabled={submitting} onClick={closeConfirm} type="button" variant="secondary">{jazzrProof ? "Back to selection" : "Cancel"}</Button>
            <Button disabled={submitting || !readyToConfirm} onClick={() => void finalize()} type="button">
              {submitting ? <><LoaderCircle className={styles.spinner} size={16} aria-hidden="true" /> Saving selection…</> : printShopHref ? "Continue to Prints" : jazzrProof ? "Confirm" : "Finalize"}
            </Button>
          </div>
        </div>
      </Modal>

      <Dialog aria-label="Photo proof" className={`${styles.viewer}${jazzrProof ? ` ${styles.jazzrViewer}` : ""}`} fullScreen onClose={closePreview} open={Boolean(preview)}>
        {preview ? <>
          <header className={styles.viewerHeader} onClick={event => { if (event.target === event.currentTarget) closePreview(); }}>
            <span>{previewIndex + 1} / {view.items.length}</span>
            <button aria-label="Close photo proof" aria-describedby={guideStep === "close" ? guideInstructionId : undefined}
              className={styles.viewerControl} onClick={closePreview} ref={tutorialClose} type="button"><X size={24} /></button>
          </header>
          <div className={styles.viewerImage} onClick={event => { const moved = swiped.current; swiped.current = false; if (event.target === event.currentTarget && !moved) closePreview(); }} onContextMenu={event => event.preventDefault()} onCopy={event => event.preventDefault()} onTouchStart={event => { swiped.current = false; const point = event.touches[0]; swipeStart.current = { x: point.clientX, y: point.clientY }; }} onTouchEnd={event => { const start = swipeStart.current; swipeStart.current = null; const end = event.changedTouches[0]; swiped.current = Boolean(start && (Math.abs(end.clientX - start.x) > 10 || Math.abs(end.clientY - start.y) > 10)); if (start && Math.abs(end.clientX - start.x) > 50 && Math.abs(end.clientX - start.x) > Math.abs(end.clientY - start.y)) navigatePreview(end.clientX < start.x ? 1 : -1); }}>
            <button
              aria-label={selected.has(preview.id) ? "Remove this photo from selection" : "Select this photo"}
              className={`${styles.viewerPhoto} ${selected.has(preview.id) ? styles.selected : ""}`}
              disabled={submitting || failedImages.includes(preview.id) || guideStep === "close"}
              onClick={event => { if (!swiped.current || event.detail === 0) toggle(preview.id); }}
              tabIndex={-1}
              type="button"
            >
              <PhotoImage width={preview.width} height={preview.height} fallback="Photo unavailable" alt={preview.altText || (jazzrProof ? `Photo ${previewIndex + 1}` : photoLabel(preview, previewIndex))} draggable={false} referrerPolicy="no-referrer" src={proofUrl(preview.id)} />
            </button>
          </div>
          <nav aria-label="Photo navigation" className={styles.viewerNavigation} onClick={event => { if (event.target === event.currentTarget) closePreview(); }}>
          <button aria-label="Previous photo" className={styles.viewerControl} disabled={view.items.length < 2 || guideStep === "close"} onClick={() => navigatePreview(-1)} type="button"><ChevronLeft size={28} /></button>
          <button className={styles.previewSelect} disabled={submitting || failedImages.includes(preview.id) || guideStep === "close"} onClick={() => toggle(preview.id)} type="button">
            {selected.has(preview.id) ? "Remove selection" : "Select photo"}
          </button>
          <button aria-label="Next photo" className={styles.viewerControl} disabled={view.items.length < 2 || guideStep === "close"} onClick={() => navigatePreview(1)} type="button"><ChevronRight size={28} /></button>
          </nav>
          {currentHint === "close" && <ProofTutorialHint step={currentHint} target={tutorialClose} onSkip={finishTutorial} onNext={finishTutorial} />}
        </> : null}
      </Dialog>
      <Modal className={styles.confirmDialog} onClose={() => setPendingExtraId(null)} open={pendingExtraId !== null} title="Add an extra photo?">
        <div className={styles.confirmBody}>
          <p>You’ve reached your package limit. Add this photo for <strong>{money(extraPrice, currency)}</strong>?</p>
          <p>After you accept, additional photos will be added to your cart at {money(extraPrice, currency)} each without asking again.</p>
          <div className={styles.confirmActions}><Button onClick={() => setPendingExtraId(null)} type="button" variant="secondary">Keep my package</Button><Button disabled={locked || submitting} onClick={acceptExtras} type="button">Add photo for {money(extraPrice, currency)}</Button></div>
        </div>
      </Modal>
    </main>
  );
}
