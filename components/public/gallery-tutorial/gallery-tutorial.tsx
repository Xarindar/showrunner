"use client";

// Canonical Photos and Prints guide. Sync the copy in Photosite with scripts/sync-gallery-tutorial.mjs.
import { ArrowRight } from "lucide-react";
import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import styles from "./gallery-tutorial.module.css";

type GuidePosition = {
  left: number; top: number; width: number; height: number;
  bubbleLeft: number; bubbleTop: number; arrowLeft: number;
};

type GalleryTutorialHintProps = {
  label: string;
  target: RefObject<HTMLElement | null> | string;
  step: number;
  total: number;
  instruction: string;
  instructionId?: string;
  variant?: "tap" | "control" | "info" | "panel";
  scrollToTarget?: boolean;
  onSkip?: () => void;
  nextLabel?: string;
  onNext?: () => void;
};

// Single-Finger Tap by @gracelle, adapted from https://codepen.io/gracelle/pen/MeNjQR
// MIT license and attribution in public/proof-delivery/tap-gesture.LICENSE.txt.
function TapGesture() {
  return <svg className={styles.finger} data-tap-gesture="" viewBox="40 28 120 144" aria-hidden="true">
    <circle cx="89.43" cy="64.48" r="19.46" />
    <path d="M139.93,102.68,98.81,95.75V65.2A9.25,9.25,0,0,0,89.56,56h0a9.25,9.25,0,0,0-9.25,9.25v57.36L71,111.77c-3.61-3.61-8.44-3.89-13.08,0,0,0-7.24,5.84-3.83,9.25l34,34h42.63a9.25,9.25,0,0,0,9.07-7.43l6.82-34.09A9.28,9.28,0,0,0,139.93,102.68Z" />
  </svg>;
}

export function GalleryTutorialHint({
  label, target, step, total, instruction, instructionId, variant = "tap", scrollToTarget = false, onSkip, nextLabel, onNext,
}: GalleryTutorialHintProps) {
  const bubble = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<GuidePosition | null>(null);
  const panel = variant === "panel";
  const tap = variant === "tap" || variant === "control";

  useLayoutEffect(() => {
    const control = typeof target === "string" ? document.getElementById(target) : target.current;
    const tip = bubble.current;
    if (!control || !tip) return;
    let frame = 0;
    let positioned = false;

    function measure() {
      if (!control || !tip) return;
      const width = document.documentElement.clientWidth;
      const height = window.innerHeight;
      let bounds = control.getBoundingClientRect();
      if (!bounds.width || !bounds.height) return;
      if (!positioned && scrollToTarget && (bounds.top < 52 || bounds.top > height - 110)) {
        control.scrollIntoView({ block: "center", behavior: "instant" });
        bounds = control.getBoundingClientRect();
      }
      const left = Math.max(4, bounds.left - 4);
      const top = Math.max(4, bounds.top - 4);
      const right = Math.min(width - 4, bounds.right + 4);
      const bottom = Math.min(height - 4, bounds.bottom + 4);
      if (right <= left || bottom <= top) return;
      const gap = variant === "control" ? 27 : 18;
      const above = top - tip.offsetHeight - gap;
      const below = bottom + gap;
      const maxTop = Math.max(12, height - tip.offsetHeight - 12);
      const bubbleTop = panel && above >= 12 ? above : below <= maxTop ? below : above >= 12 ? above : maxTop;
      const bubbleLeft = Math.max(12, Math.min((left + right - tip.offsetWidth) / 2, width - tip.offsetWidth - 12));
      const arrowLeft = Math.min(tip.offsetWidth - 22, Math.max(22, (left + right) / 2 - bubbleLeft));
      setPosition({ left, top, width: right - left, height: bottom - top, bubbleLeft, bubbleTop, arrowLeft });
      if (!positioned) {
        positioned = true;
        if (variant === "info") frame = requestAnimationFrame(() => next.current?.focus({ preventScroll: true }));
        else if (tap) control.focus({ preventScroll: true });
      }
    }

    function schedule() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    }

    const observer = new ResizeObserver(schedule);
    observer.observe(control);
    observer.observe(tip);
    const gallery = control.closest("section");
    if (gallery && gallery !== control) observer.observe(gallery);
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    schedule();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, true);
    };
  }, [panel, scrollToTarget, tap, target, variant]);

  return <div className={styles.guide} data-gallery-tutorial={variant} data-enter={step === 1} aria-label={label}>
    {position && <div className={styles.spotlight} style={{ left: position.left, top: position.top, width: position.width, height: position.height }} aria-hidden="true">
      {tap && <TapGesture />}
    </div>}
    <div className={styles.bubble} ref={bubble} data-positioned={Boolean(position)}
      style={position ? { left: position.bubbleLeft, top: position.bubbleTop } : undefined}>
      {position && <span aria-hidden="true" className={styles.arrow} data-above={position.bubbleTop < position.top} style={{ left: position.arrowLeft }} />}
      <div className={styles.tipContent}>
        <div className={styles.guideActions}>
          <span>Step {step} of {total}</span>
          {onSkip && <button className={styles.skip} onClick={onSkip} type="button">Skip tutorial</button>}
        </div>
        <p id={instructionId} role="status">{instruction}</p>
        {nextLabel && <button className={styles.next} ref={next} onClick={onNext} type="button">
          {nextLabel} <ArrowRight size={16} aria-hidden="true" />
        </button>}
      </div>
    </div>
  </div>;
}
