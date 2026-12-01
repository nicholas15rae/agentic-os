/**
 * Plain words on screen (phone fix pass 12-01): internal ids never reach Nic's screen as-is.
 *
 * Action, tool and command ids ("populate_shot_list", "gmail.create_draft"), other snake_case
 * identifiers, stack traces and raw JSON are for the model and for debugging. Everything a person
 * reads goes through `plainWords` (or `plainIds`, which only renames ids and drops nothing) unless
 * Dev mode is on (the active Tony mode carries `debug_info`, e.g. Development): then the
 * technical text shows as it is. The model-facing text itself is never changed, only what is shown.
 *
 *   plainWords("Draft a shot list as a populate_shot_list action: a hook.")  → "Draft a shot list: a hook."
 *   plainWords("ignored: revise_edit refused by media_plan_check")           → "ignored: revision refused by plan check"
 */

/** Known action / tool / command ids and the words a person reads instead. */
export const ACTION_WORDS: Readonly<Record<string, string>> = {
  // Director actions (features/director/contract.ts)
  draft_brief: "brief",
  populate_shot_list: "shot list",
  match_footage: "footage match",
  propose_edit_plan: "edit plan",
  revise_edit: "revision",
  report_open_decisions: "open decisions",
  execute_verified_render: "render",
  media_plan_check: "plan check",
  director_turn: "Director reply",
  // Tools a confirmation card can name
  "gmail.create_draft": "Gmail draft",
  "gmail.send_message": "Gmail message",
  "instagram.publish_post": "Instagram post",
  "instagram.reply_comment": "Instagram reply",
  "calendar.create_event": "calendar event",
};

const ID_CHARS = "[a-z][a-z0-9]*";
/**
 * A dotted tool id ("gmail.create_draft") or a snake_case id ("populate_shot_list"); never part of
 * a path, file name, email address ("john_doe@x.com"), @handle, #hashtag or URL query
 * ("?utm_source="): those are real values Nic must see exactly, above all on a confirmation card.
 */
const ID_RE = new RegExp(`(?<![\\w./\\\\@#?&=-])(${ID_CHARS}\\.${ID_CHARS}(?:_[a-z0-9]+)+|${ID_CHARS}(?:_[a-z0-9]+)+)(?![\\w/\\\\(@=-]|\\.\\w)`, "g");

/** One id in words: the known word, else its parts spaced ("media_plan_check" → "media plan check"). */
export function idWords(id: string): string {
  const known = ACTION_WORDS[id];
  if (known) return known;
  const dot = id.indexOf(".");
  if (dot < 0) return id.replace(/_/g, " ");
  // "spotify.play_track" → "Spotify play track": the service stays, the rest in words.
  return `${id.charAt(0).toUpperCase()}${id.slice(1, dot)} ${id.slice(dot + 1).replace(/_/g, " ")}`;
}

/** Only rename ids to words: nothing else is dropped (for text Nic must see whole, like a confirmation card). */
export function plainIds(text: string): string {
  return text.replace(ID_RE, (id) => idWords(id));
}

const STACK_LINE = /^\s*(at\s+\S.*(\(.*:\d+:\d+\)|:\d+:\d+)|File\s+"[^"]+",\s+line\s+\d+.*|Traceback \(most recent call last\):|\s{2,}\S.*\.(rs|py|ts|tsx|js):\d+.*)$/;
const FENCE = /```[\s\S]*?(```|$)/g;
/** A JSON object or array as a whole value: `{"type": …}` / `[{…}]` (one nesting level is enough here). */
const JSON_BLOB = /(\{\s*"[^"]*"\s*:(?:[^{}]|\{[^{}]*\})*\}|\[\s*\{(?:[^[\]]|\[[^[\]]*\])*\])/g;

/**
 * The words a person reads: "as a <id> action" asides go, known ids become their words, other
 * snake_case ids are spaced out, stack-trace lines, code fences and raw JSON are dropped.
 */
export function plainWords(text: string): string {
  if (!text) return text;
  let s = text.replace(FENCE, "");
  // A Python traceback: everything from its header down is for debugging.
  const tb = s.search(/^Traceback \(most recent call last\):/m);
  if (tb >= 0) s = s.slice(0, tb);
  s = s
    .split(/\r?\n/)
    .filter((l) => !STACK_LINE.test(l))
    .join("\n");
  // "Draft a shot list as a populate_shot_list action: …" → "Draft a shot list: …"
  s = s.replace(new RegExp(`\\s+as\\s+(?:an?\\s+)?\`?${ID_CHARS}(?:[._][a-z0-9]+)+\`?\\s+(?:action|tool|command)s?\\b`, "gi"), "");
  s = s.replace(JSON_BLOB, "");
  s = plainIds(s);
  return s
    .replace(/[ \t]+([:.,;])/g, "$1")
    .replace(/:\s*:/g, ":")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .replace(/\s*:$/, ""); // a label whose JSON / trace was dropped
}

/**
 * A problem with one of an agent's suggestions (a Director action that failed validation, e.g.
 * "block 1: populate_shot_list: framing must be …"), in a sentence: which suggestion, never the
 * validator's detail. A refusal that already reads as words ("… not applied …") keeps them.
 */
export function plainProblem(text: string): string {
  const id = Object.keys(ACTION_WORDS).find((k) => new RegExp(`(?<![\\w.])${k.replace(".", "\\.")}(?![\\w])`).test(text));
  if (/\bnot applied\b|\brefused\b/.test(text)) {
    const s = plainWords(text);
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
  return id ? `The ${ACTION_WORDS[id]} suggestion couldn't be used.` : "One suggestion couldn't be used.";
}

/** What a message that was only technical text (JSON, a trace, a code fence) reads as: never blank. */
export const TECH_ONLY_NOTE = "(Technical details only. Turn on Dev mode to see them.)";

/** `plainWords`, but a message whose words were all technical shows a short note, never an empty bubble. */
export function plainWordsOrNote(text: string): string {
  const plain = plainWords(text);
  return plain || !text.trim() ? plain : TECH_ONLY_NOTE;
}

/** What to show: the technical text in Dev mode, plain words otherwise. */
export function shownText(text: string, dev: boolean): string {
  return dev ? text : plainWords(text);
}
