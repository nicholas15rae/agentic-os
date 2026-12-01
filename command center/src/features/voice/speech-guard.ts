/**
 * Sensitive data rule (section pass, "The bottle"): secrets are shown on screen, never spoken.
 * The one place the webview applies it: `stripForSpeech` (so every sentence, the browser voice and
 * the phone's gateway voice) and `synthBytes` (cue lines, previews, previousText) run text through
 * `speechSafe` before any TTS engine sees it. Rust's `speech_guard.rs` and the gateway's
 * `speech_guard.py` apply the same rules again right before ElevenLabs / Kokoro / XTTS. The three
 * share one case list: `src-tauri/tests/fixtures/speech_guard_cases.json`. The on-screen text is
 * never touched.
 *
 * Replaced: Luhn-valid card numbers ("the card ending in 1111"), the value after PIN / code /
 * CVV / password ("on your screen"), passport / licence / health card / SIN / SSN / ID numbers
 * ("on your screen", or "the number on your screen" for a bare SSN, a Luhn-valid 123 456 782 SIN
 * or an Ontario licence), and account numbers / IBANs ("the one ending in 6789").
 * Never replaced: phone numbers (Nic says them aloud), times, dates, prices, invoice / order /
 * tracking / booking numbers, and dev talk (task / process / PR IDs, "the code on line 42").
 * Markdown around a trigger or value ("**PIN:** `4821`") never hides it: matching runs on a copy
 * without emphasis / code markers. No setting turns it off: it's a safety rule.
 */

export type RedactionKind = "card" | "pin/code" | "password" | "id" | "account";

const SCREEN = "on your screen";

export function luhn(digits: string): boolean {
  if (!/^[0-9]+$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = digits.charCodeAt(digits.length - 1 - i) - 48;
    if (i % 2 === 1) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return sum % 10 === 0;
}

const last4 = (s: string) => s.replace(/[^A-Za-z0-9]/g, "").slice(-4);
const digitCount = (s: string) => (s.match(/[0-9]/g) ?? []).length;
const isAlnum = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
const alnumBefore = (s: string, i: number) => isAlnum(Array.from(s.slice(Math.max(0, i - 2), i)).pop());
const alnumAt = (s: string, i: number) => isAlnum(Array.from(s.slice(i, i + 2))[0]);

type Hit = [start: number, end: number, w: string];
function splice(s: string, hits: Hit[]): string {
  let out = "";
  let at = 0;
  for (const [a, b, w] of hits) {
    out += s.slice(at, a) + w;
    at = b;
  }
  return out + s.slice(at);
}

/** Emphasis and code markers out: `*`, `` ` ``, `~` always, `_` at a word's edge (snake_case stays). */
export function stripEmphasis(s: string): string {
  const cs = Array.from(s);
  return cs.filter((c, i) => !("*`~".includes(c) || (c === "_" && (!isAlnum(cs[i - 1]) || !isAlnum(cs[i + 1]))))).join("");
}

// ── Cards ───────────────────────────────────────────────────────────────────

const CARD_SHAPES = [[4, 4, 4, 4, 3], [4, 4, 4, 4], [4, 6, 5], [4, 6, 4]];
/** An invoice / order / booking ... number: the keyword is attached to it ("Invoice 4111...",
 * "order number 4111...", "Order #4111...", "ref: 4111..."). A keyword further back never counts. */
const NOT_A_CARD = /\b(?:invoice|order|tracking|reference|ref|confirmation|conf|receipt|ticket|booking|shipment|parcel|waybill|serial|isbn|upc|po)(?:\s+(?:number|num|no\.?)|\s*#)?\s*[:#]?\s*$/i;

function redactCards(s: string, kinds: RedactionKind[]): string {
  const hits: Hit[] = [];
  for (const m of s.matchAll(/[0-9]+(?:[ -][0-9]+)*/g)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (alnumBefore(s, start) || alnumAt(s, end)) continue;
    const groups = [...m[0].matchAll(/[0-9]+/g)].map((g) => [start + g.index!, start + g.index! + g[0].length] as const);
    const len = (k: number) => groups[k][1] - groups[k][0];
    for (let i = 0; i < groups.length; ) {
      let j: number | undefined;
      if (len(i) >= 13 && len(i) <= 19) j = i;
      else {
        const shape = CARD_SHAPES.find((sh) => i + sh.length <= groups.length && sh.every((n, k) => len(i + k) === n));
        if (shape) j = i + shape.length - 1;
      }
      if (j !== undefined) {
        const [a, b] = [groups[i][0], groups[j][1]];
        const digits = s.slice(a, b).replace(/[^0-9]/g, "");
        if (luhn(digits) && !NOT_A_CARD.test(s.slice(Math.max(0, a - 40), a))) {
          hits.push([a, b, `the card ending in ${last4(digits)}`]);
          kinds.push("card");
          i = j + 1;
          continue;
        }
      }
      i++;
    }
  }
  return splice(s, hits);
}

// ── Keyword-led secrets: PINs / codes, passwords, IDs, accounts ─────────────

type Kw = "secret" | "password" | "id" | "sin" | "idBare" | "account";

const WORD = String.raw`[A-Za-z][A-Za-z0-9_'’-]*`;
/** "number" / "no." / "#" / "ending in" right after the trigger (`num` set). */
const NUM = String.raw`(?<num>\s+(?:number|num|no\.?|ending(?:\s+in)?)|\s*#)?`;
/** Up to six words, then an explicit "is" / ":" ("PIN for the front door is", "PIN, which you set
 * last week, is"). Only for PINs / codes, passwords and SINs. */
const MANY = String.raw`(?<mw>(?:[\s,]+${WORD}){1,6}?(?:\s*,)?(?:\s+(?:is|was|will\s+be)\b\s*:?|\s*[:=]))`;
/** "for the alarm", "to the gate": one word, the value may follow straight on. */
const ONE = String.raw`\s+(?:for|to|on)\s+(?:the\s+|your\s+|my\s+|our\s+)?(?<fw>[A-Za-z][A-Za-z0-9_'’.-]*)`;
const REST = String.raw`(?:\s*,)?(?<ex>\s*(?:'s|’s)\b|\s+(?:is|was|will\s+be|would\s+be|should\s+be|reads)\b\s*:?|\s*[:=]|\s*[-—–]\s|\s*[—–(])?-?\s*(?:(?:still|now|just|currently)\s+)?(?:#\s*)?`;
const FILLER_MANY = `${NUM}(?:${MANY}|${ONE})?${REST}`;
const FILLER_ONE = `${NUM}(?:${ONE})?${REST}`;

const TRIGGERS: [Kw, RegExp][] = [
  ["account", new RegExp(String.raw`\b(?:bank\s+account|account|acct|chequing|checking|savings|routing|iban|card\s+number)\b` + FILLER_ONE, "gi")],
  ["id", new RegExp(String.raw`\b(?:passport|driver'?s\s+licen[cs]e|licen[cs]e|health\s+card|health\s+number|ohip|social\s+insurance|social\s+security|ssn|(?:government|national|personal|member|student|employee|tax)\s+id)\b` + FILLER_ONE, "gi")],
  ["sin", new RegExp(String.raw`\bsin\b` + FILLER_MANY, "gi")],
  // A bare "ID" (case-sensitive): only with "is" / ":" / "number" ("Task ID 1234 is done" stays).
  ["idBare", new RegExp(String.raw`\bID\b` + FILLER_ONE, "g")],
  ["password", new RegExp(String.raw`\b(?:wi-?fi\s+passwords?|passwords?|passphrases?|passwd|pwd|pw)\b` + FILLER_MANY, "gi")],
  ["secret", new RegExp(String.raw`\b(?:pins?|passcodes?|cvv2|cvv|cvc|otp|codes?)\b` + FILLER_MANY, "gi")],
];

/** "zip code", "promo code", "error code", "booking ID" ...: not secrets. */
const EXEMPT_BEFORE = /\b(?:postal|zip|caller|area|country|error|status|http|exit|return|source|promo|discount|coupon|dress|qr|bar|morse|colou?r|tax|product|course|class|airport|station|language|booking|confirmation|reference|ref|tracking|order|flight|fare|seat|invoice|ticket|reservation|record|locator|transaction|shipment|parcel|session|request|job|item|sku|model|style)[\s-]*$/i;
/** Dev and agent talk: "Task ID 1234", "Process ID 12345", "PR ID 88". IDs only (a card PIN is a PIN). */
const EXEMPT_BEFORE_ID = /\b(?:task|process|issue|pr|pull\s+request|commit|build|run|thread|message|chat|kanban|card)[\s-]*$/i;
/** "the code on line 420", "the code to branch 1234": not a value for the code. */
const NOT_A_PLACE = new Set("line lines branch file files commit page step task issue ticket pr row column port version chapter slide item level".split(" "));
/** A date or time is never a PIN or an ID ("The code is 2026-11-30"). */
const DATE = /^(?:[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}|[0-9]{1,2}\/[0-9]{1,2}\/[0-9]{2,4}|[0-9]{1,2}:[0-9]{2})(?![0-9])/;
/** A count, not a secret ("code 1000 lines", "account 12345 users"). */
const UNIT_AFTER = /^\s+(?:lines?|users?|items?|files?|times?|errors?|tests?|percent|ms|seconds?|minutes?|hours?|days?|weeks?|months?|years?|bytes?|kb|mb|gb|views?|people|dollars?|bucks)\b/i;
/** "PINs: 4821 and 1234", "codes 1111, 2222". */
const LIST_NEXT = /^(?:\s*,\s*(?:(?:and|or)\s+)?|\s+(?:and|or|&)\s+)/;

const STOP = new Set(
  ("on in the a an your my his her our their it this that not none no yes also too very still now wrong correct right weak strong set reset saved stored required " +
    "needed missing invalid valid ok okay fine good bad new old same different ready safe secure hidden shown visible below above here there long short easy hard due " +
    "blank empty case sensitive about for and or but if when so manager protected expires changes works is was").split(" "),
);

function commonWord(tok: string): boolean {
  const l = tok.toLowerCase();
  return /^[A-Za-z]+$/.test(tok) && (STOP.has(l) || (l.length > 4 && ["ed", "ing", "ly", "able"].some((e) => l.endsWith(e))));
}

function looksSecret(tok: string): boolean {
  return /[0-9]/.test(tok) || /[^\p{L}\p{N}'-]/u.test(tok) || /\p{Lu}/u.test(tok.slice(1));
}

/** A quoted value: its length including the quotes. */
function quoted(rest: string): number | null {
  const m = /^["'“‘]([^"'”’]{1,63})["'”’]/.exec(rest);
  return m ? m[0].length : null;
}

type How = { explicit: boolean; introduced: boolean; upper: boolean };

/** One value after a trigger: [length, replacement], or null (nothing secret there). */
function token(kind: Kw, rest: string, how: How): [number, string] | null {
  const counted = (n: number) => UNIT_AFTER.test(rest.slice(n));
  switch (kind) {
    case "secret": {
      const q = quoted(rest);
      if (q && digitCount(rest.slice(0, q)) > 0) return [q, SCREEN];
      if (DATE.test(rest)) return null;
      const m = /^(?:[0-9]+(?:[ -][0-9]{1,6})*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)/.exec(rest);
      if (!m) return null;
      const alnum = m[0].replace(/[^A-Za-z0-9]/g, "").length;
      return alnum >= 3 && digitCount(m[0]) > 0 && !alnumAt(rest, m[0].length) && !counted(m[0].length) ? [m[0].length, SCREEN] : null;
    }
    case "password": {
      const q = quoted(rest);
      if (q) return [q, SCREEN];
      const tok = (rest.split(/\s/)[0] ?? "").replace(/[.,!?;:)\]]+$/, "");
      if (!tok || !/[\p{L}\p{N}]/u.test(tok)) return null;
      const secret = how.explicit ? !commonWord(tok) : looksSecret(tok) && !commonWord(tok);
      return secret ? [tok.length, SCREEN] : null;
    }
    case "sin": {
      if (!how.introduced && !how.upper) return null;
      const m = /^[0-9]{3}[ -]?[0-9]{3}[ -]?[0-9]{3}/.exec(rest);
      return m && !alnumAt(rest, m[0].length) && !/^[ -][0-9]/.test(rest.slice(m[0].length)) ? [m[0].length, SCREEN] : null;
    }
    case "idBare":
    case "id": {
      if ((kind === "idBare" && !how.introduced) || DATE.test(rest)) return null;
      const m = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?: [0-9]+)*(?: [A-Z]{1,2}\b)?/.exec(rest);
      if (!m) return null;
      let t = m[0];
      // A trailing letter code only rides along after digits ("1234 567 890 AB").
      const sp = t.lastIndexOf(" ");
      if (sp > 0 && /^[A-Z]+$/.test(t.slice(sp + 1)) && !/[0-9]$/.test(t.slice(0, sp))) t = t.slice(0, sp);
      const first = t.split(/[ -]/)[0];
      return digitCount(t) >= 4 && digitCount(first) > 0 && !counted(t.length) ? [t.length, SCREEN] : null;
    }
    case "account": {
      const iban = /^[A-Z]{2}[0-9]{2}(?: ?[A-Z0-9]{1,4}){3,8}\b/.exec(rest);
      if (iban) return [iban[0].length, `the one ending in ${last4(iban[0])}`];
      const m = /^[0-9]+(?:[ -][0-9]+)*/.exec(rest);
      if (!m || digitCount(m[0]) < 5 || alnumAt(rest, m[0].length) || counted(m[0].length)) return null;
      // "account 12345 users": without "is" / ":" / "number", a word straight after means a count.
      if (!how.introduced && /^\s+[a-z]/.test(rest.slice(m[0].length))) return null;
      return [m[0].length, `the one ending in ${last4(m[0])}`];
    }
  }
}

const KIND_OF: Record<Kw, RedactionKind> = { secret: "pin/code", password: "password", id: "id", sin: "id", idBare: "id", account: "account" };
const LISTS: ReadonlySet<Kw> = new Set<Kw>(["secret", "id", "sin", "idBare", "account"]);

function redactKeywords(text: string, kinds: RedactionKind[]): string {
  let s = text;
  for (const [kind, trig] of TRIGGERS) {
    const hits: Hit[] = [];
    let lastEnd = 0;
    for (const c of s.matchAll(trig)) {
      const start = c.index!;
      let end = start + c[0].length;
      if (start < lastEnd) continue;
      const before = s.slice(Math.max(0, start - 24), start);
      if (kind !== "password" && kind !== "account" && EXEMPT_BEFORE.test(before)) continue;
      if ((kind === "id" || kind === "idBare") && EXEMPT_BEFORE_ID.test(before)) continue;
      const g = c.groups ?? {};
      if (g.fw !== undefined && NOT_A_PLACE.has(g.fw.toLowerCase())) continue;
      const how: How = {
        explicit: g.ex !== undefined,
        introduced: g.ex !== undefined || g.mw !== undefined || g.num !== undefined,
        upper: /^SIN$/.test(c[0].slice(0, 3)),
      };
      let t = token(kind, s.slice(end), how);
      while (t) {
        hits.push([end, end + t[0], t[1]]);
        lastEnd = end + t[0];
        kinds.push(KIND_OF[kind]);
        const sep = LISTS.has(kind) ? LIST_NEXT.exec(s.slice(lastEnd)) : null;
        if (!sep) break;
        end = lastEnd + sep[0].length;
        t = token(kind, s.slice(end), how);
      }
    }
    s = splice(s, hits);
  }
  return s;
}

// ── Bare ID shapes ──────────────────────────────────────────────────────────

/** Not part of a longer number ("123 456 789 012") or a word. */
function isolated(s: string, a: number, b: number): boolean {
  const joinedBefore = /[ -]$/.test(s.slice(a - 1, a)) && /[0-9]/.test(s.slice(a - 2, a - 1));
  const joinedAfter = /^[ -][0-9]/.test(s.slice(b, b + 2));
  return !alnumBefore(s, a) && !alnumAt(s, b) && !(a >= 2 && joinedBefore) && !joinedAfter;
}

const BARE: [RegExp, boolean][] = [
  [/[0-9]{3}-[0-9]{2}-[0-9]{4}/g, false],
  [/[0-9]{3}[ -][0-9]{3}[ -][0-9]{3}/g, true],
  [/[A-Z][0-9]{4}[ -]?[0-9]{5}[ -]?[0-9]{5}/g, false],
];

function redactBareIds(text: string, kinds: RedactionKind[]): string {
  let s = text;
  for (const [re, needsLuhn] of BARE) {
    const hits: Hit[] = [];
    for (const m of s.matchAll(re)) {
      const a = m.index!;
      const b = a + m[0].length;
      if (!isolated(s, a, b) || (needsLuhn && !luhn(m[0].replace(/[ -]/g, "")))) continue;
      hits.push([a, b, "the number on your screen"]);
      kinds.push("id");
    }
    s = splice(s, hits);
  }
  return s;
}

/** The text with every secret replaced, and the kinds taken out (for a debug line: never values).
 * Nothing sensitive: the text comes back exactly as given. Something sensitive: it comes back
 * without emphasis / code markers, so markdown can never wrap a value past the rule. */
export function redactForSpeech(text: string): { text: string; kinds: RedactionKind[] } {
  const kinds: RedactionKind[] = [];
  const s = redactBareIds(redactKeywords(redactCards(stripEmphasis(text), kinds), kinds), kinds);
  return { text: kinds.length ? s : text, kinds };
}

/** `redactForSpeech`'s text only: what a TTS engine may hear. */
export function speechSafe(text: string): string {
  return redactForSpeech(text).text;
}

let reporter: ((kinds: RedactionKind[]) => void) | null = null;

/** Where `speechSafeReported` sends the kinds it removed (engines.ts: a Dev-mode-only log line). */
export function onSpeechRedacted(fn: ((kinds: RedactionKind[]) => void) | null): void {
  reporter = fn;
}

/** `speechSafe`, reporting what kinds were taken out (never the values) to `onSpeechRedacted`. */
export function speechSafeReported(text: string): string {
  const r = redactForSpeech(text);
  if (r.kinds.length && reporter) {
    try {
      reporter(r.kinds);
    } catch {
      /* a debug line never stops speech */
    }
  }
  return r.text;
}

/** A trigger and its introducer right before a streamed chunk's cut ("the door code is:", "PIN
 * for the front door is") means the value comes in the NEXT chunk, where its trigger is gone: the
 * cut has to wait. A bare "the code," or "your account," doesn't hold anything back. */
const TRIGGER_AT_END = new RegExp(
  String.raw`\b(?:pins?|passcodes?|cvv2?|cvc|otp|codes?|passwords?|passphrases?|pw|pwd|passport|licen[cs]e|health\s+card|ohip|sin|ssn|id|social\s+insurance|social\s+security|account|acct|iban|routing)\b` +
    String.raw`(?:\s+(?:number|num|no\.?)|\s*#)?(?:[\s,]+${WORD}){0,6}?(?:\s*,)?(?:\s+(?:is|was|will\s+be)\s*[:,;]?|\s*[:=(#—–-])\s*$`,
  "i",
);

export function endsOnSensitiveTrigger(chunk: string): boolean {
  return TRIGGER_AT_END.test(chunk);
}
