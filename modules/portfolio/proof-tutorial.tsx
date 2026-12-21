"use client";

import { ArrowRight, Pause, Play } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { desktopGalleryMedia, galleryIntroLimit, mobileIntroLimit } from "@/lib/portfolio/proof-images";
import { Dialog } from "@/components/ui/dialog";
import { GalleryTutorialHint } from "@/components/public/gallery-tutorial/gallery-tutorial";
import styles from "./proof-client.module.css";

type IntroStep = "welcome" | "package";
export type GuideStep = "select" | "unselect" | "expand" | "close" | "count" | "help";

const instructions: Record<GuideStep, string> = {
  select: "Tap this photo to select it.",
  unselect: "Tap it again to remove it.",
  expand: "Tap here to enlarge the photo.",
  close: "Tap the X to return to your gallery.",
  count: "See how many photos you can still choose.",
  help: "You can replay this guide here anytime."
};

const steps = Object.keys(instructions);
export const guideInstructionId = "proof-tutorial-instruction";

function IntroCollage({ photos, ready, onReady }: { photos: string[]; ready: boolean; onReady: () => void }) {
  const collage = useRef<HTMLDivElement>(null);
  const [paused, setPaused] = useState(false);
  const [ratios, setRatios] = useState<Record<string, number>>({});
  // Freeze the opening set for both steps, including when the viewport rotates.
  const [covers] = useState(() => photos.slice(0, window.matchMedia(desktopGalleryMedia).matches ? galleryIntroLimit : mobileIntroLimit));
  const settled = covers.every(src => src in ratios);
  const available = covers.filter(src => ratios[src] !== 0);

  useEffect(() => {
    if (settled) return;
    // On a stalled connection, repeat the images that arrived. With none,
    // the wordmark and controls stay on Jazzr green.
    const timeout = window.setTimeout(() => {
      setRatios(previous => Object.fromEntries(covers.map(src => [src, previous[src] ?? 0])));
    }, 4500);
    return () => window.clearTimeout(timeout);
  }, [covers, settled]);

  useEffect(() => {
    if (ready || !settled) return;
    let current = true;
    // The portrait/landscape sort may change which image belongs to each slot.
    // Decode the final frames before revealing either the strips or the text.
    const frames = Array.from(collage.current?.querySelectorAll("img") ?? []);
    void Promise.allSettled(frames.map(image => image.decode())).then(() => { if (current) onReady(); });
    return () => { current = false; };
  }, [settled, ready, onReady]);

  if (!available.length) return null;
  if (settled) available.sort((a, b) => ratios[b] - ratios[a]);
  const middle = Math.ceil(available.length / 2);
  const wide = available.slice(0, middle);
  const tall = available.slice(middle);

  function measure(src: string, ratio: number) {
    setRatios(previous => src in previous ? previous : { ...previous, [src]: ratio });
  }

  function photo(src: string, index: number) {
    // Only reduced, access-controlled intro images belong here. Keep them out of image optimizers.
    // eslint-disable-next-line @next/next/no-img-element
    return <img key={index} fetchPriority="high" src={src} alt="" draggable={false} referrerPolicy="no-referrer"
      onLoad={({ currentTarget }) => measure(src, currentTarget.naturalWidth / currentTarget.naturalHeight)}
      onError={() => measure(src, 0)} />;
  }

  return <>
    <div ref={collage} className={styles.collage} data-paused={paused} aria-hidden="true" onContextMenu={event => event.preventDefault()}>
      {available.length === 1 ? photo(available[0], 0) : [0, 1].map(row => {
        // Repeat a complete strip once so a half-width translation has no visible seam.
        const strip = Array.from({ length: 4 }, (_, index) => {
          const pool = (index + row) % 2 === 0 ? wide : tall;
          return pool[(row * 2 + Math.floor(index / 2)) % pool.length];
        });
        return <div key={row} className={styles.strip}>{strip.concat(strip).map(photo)}</div>;
      })}
    </div>
    {ready && available.length > 1 && <button type="button" className={styles.motionToggle}
      aria-label={paused ? "Resume photo motion" : "Pause photo motion"} onClick={() => setPaused(value => !value)}>
      {paused ? <Play size={16} aria-hidden="true" /> : <Pause size={16} aria-hidden="true" />}
    </button>}
  </>;
}

async function revealGallery(screen: HTMLElement, mark: HTMLElement, destination: HTMLElement) {
  // The dialog stays modal until the gallery is fully visible. Only the wordmark crosses the fade.
  const ink = getComputedStyle(destination).color;
  const layers = Array.from(screen.children).filter(layer => layer !== mark);
  const fade = { duration: 360, easing: "ease-in-out", fill: "forwards" } as const;
  await Promise.all([
    ...layers.map(layer => layer.animate({ opacity: [getComputedStyle(layer).opacity, "0"] }, fade).finished),
    mark.animate([{ color: "#fff", offset: .35 }, { color: ink, offset: .65 }, { color: ink }], fade).finished
  ]);

  if (!screen.isConnected) return;
  const from = mark.getBoundingClientRect();
  const to = destination.getBoundingClientRect();
  const x = to.left + to.width / 2 - from.left - from.width / 2;
  const y = to.top + to.height / 2 - from.top - from.height / 2;
  const scale = Math.min(to.width / from.width, to.height / from.height);
  await mark.animate([{ transform: "none" }, { transform: `translate(${x}px, ${y}px) scale(${scale})` }], {
    duration: 520, easing: "cubic-bezier(.55, 0, .18, 1)", fill: "forwards"
  }).finished;
  await screen.animate({ opacity: [1, 0] }, fade).finished;
}

export function ProofTutorialIntro({ step, headerBrand, ready, onReady, photos, includedCount, extraPrice, canOrderPrints, onAdvance }: {
  headerBrand: RefObject<HTMLElement | null>;
  ready: boolean; onReady: () => void;
  step: IntroStep | null; photos: string[]; includedCount: number; extraPrice: string | null; canOrderPrints: boolean; onAdvance: () => void;
}) {
  const titleId = useId();
  const screen = useRef<HTMLDivElement>(null);
  const wordmark = useRef<HTMLSpanElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const detailsId = useId();
  const leaving = useRef(false);

  useLayoutEffect(() => {
    if (ready && step) action.current?.focus({ preventScroll: true });
  }, [step, ready]);

  async function advance() {
    if (leaving.current) return;
    leaving.current = true;
    try {
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      if (step === "welcome") {
        await Promise.all([content.current, action.current].map(panel =>
          panel?.animate({ opacity: [getComputedStyle(panel).opacity, "0"] }, { duration: 240, easing: "ease-in-out", fill: "forwards" }).finished));
      } else if (screen.current && wordmark.current && headerBrand.current) {
        window.scrollTo({ top: 0, behavior: "instant" });
        await revealGallery(screen.current, wordmark.current, headerBrand.current);
      }
    } catch (error) {
      // A canceled animation must not strand the client in the intro.
      if (!(error instanceof DOMException && error.name === "AbortError")) throw error;
    } finally {
      onAdvance();
      leaving.current = false;
    }
  }

  return <Dialog aria-label={ready ? undefined : "Loading gallery"} aria-busy={!ready} aria-labelledby={ready ? titleId : undefined} aria-describedby={ready ? detailsId : undefined} className={styles.intro} data-proof-intro="" fullScreen onClose={() => {}} open={step !== null}>
    {step && <div className={styles.introScreen} ref={screen} data-loading={!ready} data-step={step} tabIndex={-1}>
      <span className={styles.wordmark} ref={wordmark}>Jazzr</span>
      <div className={styles.introGround} aria-hidden="true" />
      <IntroCollage photos={photos} ready={ready} onReady={onReady} />
      {ready && <>
      <div className={styles.copy} key={step} ref={content}>
        {step === "welcome" ? <>
          <h1 id={titleId}>Welcome to<br />your gallery</h1>
          <p id={detailsId}>Thank you for choosing Jazzr Photography.</p>
        </> : <>
          <h1 id={titleId}>{includedCount} {includedCount === 1 ? "photo" : "photos"} included</h1>
          <div id={detailsId}>
            <p>Download your favorites in full resolution.{extraPrice && <><br />Extra photos are <strong>{extraPrice} each.</strong></>}</p>
            {canOrderPrints && <p className={styles.printNote}>You can order prints after you confirm your selection.</p>}
          </div>
        </>}
      </div>
      <button key={step + "-action"} ref={action} aria-describedby={step === "package" ? `${titleId} ${detailsId}` : undefined} className={styles.introAction} onClick={() => void advance()} type="button">
        {step === "welcome" ? "Get started" : "Start Selection"} <ArrowRight size={19} strokeWidth={1.5} aria-hidden="true" />
      </button>
      </>}
    </div>}
  </Dialog>;
}

export function ProofTutorialHint({ step, target, onSkip, onNext, readyToConfirm }: {
  step: GuideStep; readyToConfirm?: boolean; target: RefObject<HTMLElement | null>; onSkip: () => void; onNext: () => void;
}) {
  const info = step === "count" || step === "help";
  return <GalleryTutorialHint label="Photo selection tutorial" target={target} step={steps.indexOf(step) + 1} total={steps.length}
    instructionId={guideInstructionId}
    instruction={step === "count" && readyToConfirm ? "Continue here when your selection is ready." : instructions[step]}
    variant={info ? "info" : step === "expand" || step === "close" ? "control" : "tap"}
    scrollToTarget={step === "select" || step === "unselect" || step === "expand"}
    onSkip={step === "help" ? undefined : onSkip} onNext={onNext}
    nextLabel={info ? step === "count" ? "Next" : "Done" : undefined} />;
}
