"use client";

import { useEffect, useRef, type ComponentPropsWithoutRef, type ReactNode } from "react";
import styles from "./photo-image.module.css";

type Props = ComponentPropsWithoutRef<"img"> & {
  alt: string;
  desktop?: { media: string; srcSet: string };
  fallback?: ReactNode;
  onUnavailable?: () => void;
};

export function PhotoImage({ alt, desktop, fallback, onUnavailable, src, srcSet, ...props }: Props) {
  const image = useRef<HTMLImageElement>(null);
  const unavailable = useRef(onUnavailable);
  useEffect(() => { unavailable.current = onUnavailable; }, [onUnavailable]);
  const key = JSON.stringify([src, srcSet, desktop?.srcSet]);
  useEffect(() => {
    const photo = image.current;
    const frame = photo?.closest<HTMLElement>("[data-photo-state]");
    if (!photo || !frame) return;
    let active = true;

    async function reveal() {
      if (!photo || !frame) return;
      const source = photo.currentSrc;
      try { await photo.decode(); } catch { /* A responsive source may have changed. */ }
      if (active && photo.complete && photo.naturalWidth && source === photo.currentSrc) frame.dataset.photoState = "ready";
    }

    function fail() {
      if (frame) frame.dataset.photoState = "error";
      unavailable.current?.();
    }
    photo.addEventListener("load", reveal);
    photo.addEventListener("error", fail);
    if (photo.complete) {
      if (photo.naturalWidth) void reveal();
      else if (photo.currentSrc) fail();
    }
    return () => {
      active = false;
      photo.removeEventListener("load", reveal);
      photo.removeEventListener("error", fail);
    };
  }, [key]);

  // These URLs already return the authorized and appropriately sized image.
  // eslint-disable-next-line @next/next/no-img-element
  const content = <img {...props} alt={alt} src={src} srcSet={srcSet} ref={image} />;
  return <span key={key} className={styles.frame} data-photo-state="loading">
    {desktop ? <picture><source {...desktop} />{content}</picture> : content}
    {fallback && <span className={styles.fallback}>{fallback}</span>}
  </span>;
}
