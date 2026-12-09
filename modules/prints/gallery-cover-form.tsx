"use client";

import { useActionState, useState } from "react";
import Image from "next/image";
import { Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { Notification } from "@/components/ui/notifications";
import { coverOrientation, validCoverPhotoIds, type CoverPhoto } from "@/lib/prints/gallery-cover";
import { saveGalleryCover } from "./gallery-cover-actions";
import styles from "./prints.module.css";

type Layout = "automatic" | "landscape" | "portrait";
type Photo = CoverPhoto & { title: string; url: string };

export function GalleryCoverForm({ categoryId, savedIds, photos }: {
  categoryId: string; savedIds: string[]; photos: Photo[];
}) {
  const [state, action, pending] = useActionState(saveGalleryCover, {});
  const [layout, setLayout] = useState<Layout>(savedIds.length === 3 ? "portrait" : savedIds.length === 1 ? "landscape" : "automatic");
  const [choices, setChoices] = useState({ landscape: savedIds.length === 1 ? savedIds : [], portrait: savedIds.length === 3 ? savedIds : [] });
  const selected = layout === "automatic" ? [] : choices[layout];
  const available = photos.filter(photo => coverOrientation(photo) === layout);
  const slots = layout === "portrait" ? 3 : layout === "landscape" ? 1 : 0;

  return <form action={action} className="stack" onReset={event => event.preventDefault()}>
    {state.error && <Notification tone="danger" eventKey={state}>{state.error}</Notification>}
    {state.message && <Notification eventKey={state}>{state.message}</Notification>}
    <input type="hidden" name="categoryId" value={categoryId} />
    <input type="hidden" name="savedIds" value={JSON.stringify(state.savedIds ?? savedIds)} />
    <section aria-labelledby="cover-heading" className="ui-section-card">
      <div className="ui-section-header"><h2 id="cover-heading">Gallery cover</h2></div>
      <div className="ui-section-body">
        <Field label="Cover layout" hint="Choose from the photos published in this print gallery.">
          <Select name="layout" value={layout} onChange={event => setLayout(event.currentTarget.value as Layout)}>
            <option value="automatic">Automatic</option>
            <option value="landscape">One landscape photo</option>
            <option value="portrait">Three portrait photos</option>
          </Select>
        </Field>
        {layout !== "automatic" && <div className={styles.coverPhotos}>
          {Array.from({ length: slots }, (_, index) => {
            const photo = available.find(item => item.id === selected[index]);
            return <div key={index} className="stack">
              <Field label={slots === 1 ? "Landscape photo" : `Portrait photo ${index + 1}`}>
                <Select name="photo" required value={photo?.id || ""} onChange={event => {
                  const id = event.currentTarget.value;
                  setChoices(current => ({ ...current, [layout]: Array.from({ length: slots }, (_, i) => i === index ? id : current[layout][i] || "") }));
                }}>
                  <option value="">Choose a photo</option>
                  {available.map(item => <option key={item.id} value={item.id} disabled={selected.includes(item.id) && item.id !== photo?.id}>{item.title}</option>)}
                </Select>
              </Field>
              {photo?.width && photo.height ? <Image className={styles.coverPreview} src={photo.url} alt={photo.title}
                width={photo.width} height={photo.height} unoptimized /> : null}
            </div>;
          })}
        </div>}
        {available.length < slots && <p className="muted-text">Publish more {layout} photos in this gallery to use this layout.</p>}
        <div className="module-modal-actions">
          <Button disabled={pending || (layout !== "automatic" && !validCoverPhotoIds(selected, available).length)}>
            <Save size={16} />{pending ? "Saving…" : "Save cover"}
          </Button>
        </div>
      </div>
    </section>
  </form>;
}
