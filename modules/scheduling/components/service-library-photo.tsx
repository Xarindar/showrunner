"use client";

import Image from "next/image";
import { ImagePlus, X } from "lucide-react";
import { useState } from "react";
import { AssetPicker, type AssetPickerAsset } from "@/components/ui/asset-picker";
import { Button } from "@/components/ui/button";
import { useNotify } from "@/components/ui/notifications";
import { ImageFramingControl } from "@/modules/content/studio/image-framing-control";
import { centeredFraming, type ImageFraming } from "@/modules/content/studio/image-framing";
import { uploadServiceMediaAssetAction } from "../actions";
import styles from "./service-library-picker.module.css";

type Photo = { mediaAssetId: string | null; imageUrl: string; imageFraming: ImageFraming };
export function ServiceLibraryPhoto({ value, canUpload, onChange }: { value: Photo; canUpload: boolean; onChange: (photo: Photo) => void }) {
  const [framingOpen, setFramingOpen] = useState(false);
  const notify = useNotify();
  function choose(asset: AssetPickerAsset) {
    onChange({ mediaAssetId: asset.id, imageUrl: asset.url || asset.thumbnailUrl, imageFraming: centeredFraming });
    setFramingOpen(true);
    notify("Photo selected. Save the library service to keep it.");
  }
  const position = `${value.imageFraming.imagePositionX}% ${value.imageFraming.imagePositionY}%`;
  return <div className={styles.photoField} role="group" aria-label="Optional add-on photo">
    <AssetPicker assets={[]} canUpload={canUpload} uploadAction={uploadServiceMediaAssetAction} onSelectAsset={choose} title="Choose add-on photo" confirmLabel="Use photo" triggerClassName={styles.photoPicker}>
      {value.imageUrl ? <Image src={value.imageUrl} alt="Add-on preview" fill sizes="224px" unoptimized style={{ objectFit: "cover", objectPosition: position, transformOrigin: position, transform: `scale(${value.imageFraming.imageZoom})` }} /> : <><ImagePlus size={24} aria-hidden="true" /><span>Choose or upload photo</span></>}
    </AssetPicker>
    <div className={styles.photoTools}>
      <span className={styles.hint}>Optional. Show the result or product clients receive.</span>
      {value.imageUrl && <>
        <ImageFramingControl source={value.imageUrl} ratio={3 / 2} value={value.imageFraming} open={framingOpen} onOpenChange={setFramingOpen} onChange={imageFraming => onChange({ ...value, imageFraming })} />
        <Button type="button" variant="ghost" size="sm" onClick={() => onChange({ mediaAssetId: null, imageUrl: "", imageFraming: centeredFraming })}><X size={16} aria-hidden="true" />Remove photo</Button>
      </>}
    </div>
  </div>;
}
