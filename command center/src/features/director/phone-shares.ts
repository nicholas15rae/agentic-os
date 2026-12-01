/**
 * Section 27.1 (pure): media shared from the phone for the Director. The share sheet uploads the
 * file and files it in Documents tagged `for: "director"`, `source: "phone-share"`
 * (features/share/share-inbox.ts); this picks those out for the media bin's "From your phone" list.
 */

/** A Documents row as the share sheet writes it (other Documents rows have other fields). */
export interface SharedDoc {
  id: string;
  title?: string;
  kind?: string;
  for?: string;
  fileId?: string;
  mime?: string;
  size?: number;
  source?: string;
  _created?: number;
  _deleted?: boolean;
}

/** Shared-from-the-phone rows tagged for `dest` that have a file, newest first. Pure. */
export function phoneShares(docs: readonly SharedDoc[], dest: "director" | "scene-reader" = "director"): SharedDoc[] {
  return docs
    .filter((d) => !d._deleted && d.source === "phone-share" && d.for === dest && typeof d.fileId === "string" && d.fileId.length > 0)
    .sort((a, b) => (b._created ?? 0) - (a._created ?? 0));
}

/** What kind of media a shared row is, from its type. Pure. */
export function sharedKind(mime: string | undefined): "video" | "image" | "audio" | "file" {
  const m = (mime ?? "").toLowerCase();
  if (m.startsWith("video/")) return "video";
  if (m.startsWith("image/")) return "image";
  if (m.startsWith("audio/")) return "audio";
  return "file";
}
