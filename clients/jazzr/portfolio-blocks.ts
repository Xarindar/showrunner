import { configuredBlock } from "@/modules/content/studio/manifest";
import { centeredFraming, framingImageSource } from "@/modules/content/studio/image-framing";

export function jazzrPortfolioPhotoBlocks(galleries: { id: string; title: string; coverImageUrl: string }[]) {
  return galleries.map(gallery => configuredBlock(`portfolio-cover-${gallery.id}`, "strip", ["portfolio"], {
    label: `${gallery.title} photo`, editableFields: ["images"], fixedRows: true,
    allowRandomPhotos: true, limits: { images: 1 }, minimums: { images: 1 },
    defaults: { texts: [], links: [], images: [{ id: "photo", url: framingImageSource(gallery.coverImageUrl), alt: gallery.title, caption: "", photoMode: "selected", ...centeredFraming }] },
    presentation: { selector: `[data-gallery-id="${gallery.id}"]` },
    editorGroups: [{ label: "Collection photo", fields: [{ path: "images.0", label: "Photo" }] }],
  }));
}
