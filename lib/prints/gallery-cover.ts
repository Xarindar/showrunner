export type CoverPhoto = { id: string; width?: number; height?: number };

export function coverOrientation({ width, height }: CoverPhoto) {
  if (!width || !height || width === height) return null;
  return width > height ? "landscape" : "portrait";
}

export function validCoverPhotoIds(ids: string[], photos: CoverPhoto[]) {
  if (ids.length !== 1 && ids.length !== 3) return [];
  if (new Set(ids).size !== ids.length) return [];
  const orientation = ids.length === 1 ? "landscape" : "portrait";
  return ids.every(id => {
    const photo = photos.find(candidate => candidate.id === id);
    return photo && coverOrientation(photo) === orientation;
  }) ? ids : [];
}
