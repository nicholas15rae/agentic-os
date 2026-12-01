/**
 * 21.6: home and saved places set in Settings (pure helpers). Rust (`maps.rs` `clean_places`)
 * checks the list again on save; this only gives the Settings card an early, plain answer.
 */
import type { MapPlaces, MapSavedPlace, MapsStatus } from "@/lib/platform";

/** Suggested kinds for the list (free text; anything else is kept as typed). */
export const PLACE_KINDS = ["job site", "studio", "venue", "audition", "other"] as const;
export const PLACES_MAX = 40;
export const PLACE_NAME_MAX = 60;
export const PLACE_ADDR_MAX = 200;
const RESERVED = new Set(["home", "here", "my place", "my house"]);

export const EMPTY_PLACES: MapPlaces = { home: "", places: [] };

/** Lower case, "the " / "my " dropped, whitespace collapsed: what Maps matches names on. Pure. */
export function placeKey(s: string): string {
  const l = s.trim().toLowerCase().split(/\s+/).filter(Boolean).join(" ");
  return (l.startsWith("the ") ? l.slice(4) : l.startsWith("my ") ? l.slice(3) : l).trim();
}

/** The first problem with a draft (null = fine to save). Pure. */
export function placesProblem(p: MapPlaces): string | null {
  if (p.home.trim().length > PLACE_ADDR_MAX) return `The home address is longer than ${PLACE_ADDR_MAX} characters.`;
  if (p.places.length > PLACES_MAX) return `At most ${PLACES_MAX} saved places.`;
  const seen = new Set<string>();
  for (const sp of p.places) {
    const name = sp.name.trim();
    if (!name || !sp.address.trim()) return "Every saved place needs a name and an address.";
    if (name.length > PLACE_NAME_MAX) return `“${name.slice(0, 20)}…”: names are at most ${PLACE_NAME_MAX} characters.`;
    if (sp.address.trim().length > PLACE_ADDR_MAX) return `“${name}”: addresses are at most ${PLACE_ADDR_MAX} characters.`;
    const k = placeKey(name);
    if (RESERVED.has(k) || RESERVED.has(name.toLowerCase())) return `“${name}” already means something to Maps; pick another name.`;
    if (seen.has(k)) return `Two saved places are called “${name}”.`;
    seen.add(k);
  }
  return null;
}

/** "Home: set here" / "MAP_HOME in .env" / "Toronto city centre (default)". Pure. */
export function homeSourceLine(s: Pick<MapsStatus, "homeSet" | "homeSource"> | null): string {
  const src = s?.homeSource ?? (s?.homeSet ? "env" : "default");
  if (src === "settings") return "Home is set here.";
  if (src === "env") return "Home comes from MAP_HOME in the repo-root .env (an address set here wins).";
  return "No home set: Toronto city centre is used. Set your home or base address here (MAP_HOME in .env also works).";
}

/** A new blank row. */
export function blankPlace(kind: string = PLACE_KINDS[0]): MapSavedPlace {
  return { name: "", address: "", kind };
}
