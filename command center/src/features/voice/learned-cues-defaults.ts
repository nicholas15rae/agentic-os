/** Learned instant cues: the settings defaults (no imports, so the settings store and the voice
 * path both read them without an import cycle). Also what Settings → Reset returns to. */
export interface LearnedCuesSettings {
  learn: boolean;
  suggest: boolean;
  minRepeats: number;
  fuzzy: boolean;
}
export interface StyleLibrary {
  slang: { says: string; means: string }[];
  nicknames: { says: string; means: string }[];
  replyStyle: string;
}

export const LEARNED_CUES_DEFAULTS: Readonly<LearnedCuesSettings> = { learn: true, suggest: true, minRepeats: 3, fuzzy: true };
/** Empty: nothing is assumed about Nic's slang. */
export const STYLE_LIBRARY_DEFAULTS: Readonly<StyleLibrary> = { slang: [], nicknames: [], replyStyle: "" };
