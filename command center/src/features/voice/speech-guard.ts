/**
 * Sensitive data rule (section pass, "The bottle"): secrets are shown on screen, never spoken.
 * The one place the webview applies it: `stripForSpeech` (so every sentence, the browser voice and
 * the phone's gateway voice) and `synthBytes` (cue lines, previews, previousText) run text through
 * `speechSafe` before any TTS engine sees it. Rust's `speech_guard.rs` applies the same rules
 * again right before ElevenLabs / Kokoro. The on-screen text is never touched.
 *
 * Replaced: Luhn-valid card numbers ("the card ending in 1111"), the value after PIN / code /
 * CVV / password ("on your screen"), passport / licence / health card / SIN / SSN / ID numbers
 * ("on your screen", or "the number on your screen" for a bare SSN, a Luhn-valid 123 456 782 SIN
 * or an Ontario licence), and account numbers / IBANs ("the one ending in 6789").
 * Never replaced: phone numbers (Nic says them aloud), times, dates, prices, and invoice / order /
 * tracking / booking numbers. No setting turns it off: it's a safety rule.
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

// ── Cards ───────────────────────────────────────────────────────────────────

const CARD_SHAPES = [[4, 4, 4, 4, 3], [4, 4, 4, 4], [4, 6, 5], [4, 6, 4]];
const CARD_CONTEXT = /\b(invoice|order|tracking|reference|ref|confirmation|conf|receipt|ticket|booking|shipment|parcel|waybill|serial|isbn|upc|po|card|visa|mastercard|amex|credit|debit|account)\b/gi;
const CARD_WORDS = new Set(["card", "visa", "mastercard", "amex", "credit", "debit", "account"]);

/** The number right before `at` belongs to an invoice / order / booking ... (not a card). */
function notACard(s: string, at: number): boolean {
  const window = s.slice(Math.max(0, at - 48), at);
  const all = [...window.matchAll(CARD_CONTEXT)];
  const m = all[all.length - 1];
  if (!m) return false;
  const between = window.slice(m.index! + m[0].length).replace(/no\./gi, "no");
  return !CARD_WORDS.has(m[0].toLowerCase()) && !/[!?\n]/.test(between) && !between.includes(". ");
}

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
        if (luhn(digits) && !notACard(s, a)) {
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

type Kw = "secret" | "password" | "id" | "account";

/** After the trigger word: "number", "for the alarm", "is" / "was" / ":" / "=" / "'s" ...
 * Group `ex` is set when the value is introduced explicitly. */
const FILLER = String.raw`(?:\s+(?:number|num|no\.?)|\s*#)?(?:\s+(?:for|to|on)\s+(?:the\s+|your\s+|my\s+|our\s+)?[A-Za-z][\w'’.-]*)?(?:\s*,)?(?<ex>\s*(?:'s|’s)\b|\s+(?:is|was|will\s+be|would\s+be|should\s+be|reads)\b\s*:?|\s*[:=]|\s+-\s)?\s*(?:(?:still|now|just|currently)\s+)?(?:#\s*)?`;

/** Case-sensitive "SIN" / "ID"; everything else any case. */
const TRIGGERS: [Kw, RegExp][] = (
  [
    ["account", String.raw`\b(?:[Bb][Aa][Nn][Kk]\s+)?(?:account|acct|chequing|checking|savings|routing|iban|card\s+number)\b`, "i"],
    ["id", String.raw`\b(?:passport|driver'?s\s+licen[cs]e|licen[cs]e|health\s+card|health\s+number|ohip|social\s+insurance|social\s+security|ssn|(?:government|national|personal|member|student|employee|tax)\s+id)\b`, "i"],
    ["id", String.raw`\b(?:SIN|ID)\b`, ""],
    ["password", String.raw`\b(?:wi-?fi\s+password|password|passphrase|passwd|pwd)\b`, "i"],
    ["secret", String.raw`\b(?:pin|passcode|cvv|cvc|cvv2|otp|code)\b`, "i"],
  ] as const
).map(([k, p, f]) => [k, new RegExp(p + FILLER, `g${f}`)]);

/** "zip code", "promo code", "error code", "booking ID" ...: not secrets. */
const EXEMPT_BEFORE = /\b(postal|zip|caller|area|country|error|status|http|exit|return|source|promo|discount|coupon|dress|qr|bar|morse|colou?r|tax|product|course|class|airport|station|language|booking|confirmation|reference|ref|tracking|order|flight|fare|seat|invoice|ticket|reservation|record|locator|transaction|shipment|parcel|session|request|job|item|sku|model|style)[\s-]*$/i;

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

/** One value after a trigger: [length, replacement], or null (nothing secret there). */
function token(kind: Kw, rest: string, explicit: boolean): [number, string] | null {
  switch (kind) {
    case "secret": {
      const q = quoted(rest);
      if (q && digitCount(rest.slice(0, q)) > 0) return [q, SCREEN];
      const m = /^(?:[0-9]+(?:[ -][0-9]{1,6})*|[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*)/.exec(rest);
      if (!m) return null;
      const alnum = m[0].replace(/[^A-Za-z0-9]/g, "").length;
      return alnum >= 3 && digitCount(m[0]) > 0 && !alnumAt(rest, m[0].length) ? [m[0].length, SCREEN] : null;
    }
    case "password": {
      const q = quoted(rest);
      if (q) return [q, SCREEN];
      const tok = (rest.split(/\s/)[0] ?? "").replace(/[.,!?;:)\]]+$/, "");
      if (!tok || !/[\p{L}\p{N}]/u.test(tok)) return null;
      const secret = explicit ? !commonWord(tok) : looksSecret(tok) && !commonWord(tok);
      return secret ? [tok.length, SCREEN] : null;
    }
    case "id": {
      const m = /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*(?: [0-9]+)*(?: [A-Z]{1,2}\b)?/.exec(rest);
      if (!m) return null;
      let t = m[0];
      // A trailing letter code only rides along after digits ("1234 567 890 AB").
      const sp = t.lastIndexOf(" ");
      if (sp > 0 && /^[A-Z]+$/.test(t.slice(sp + 1)) && !/[0-9]$/.test(t.slice(0, sp))) t = t.slice(0, sp);
      const first = t.split(/[ -]/)[0];
      return digitCount(t) >= 4 && digitCount(first) > 0 ? [t.length, SCREEN] : null;
    }
    case "account": {
      const iban = /^[A-Z]{2}[0-9]{2}(?: ?[A-Z0-9]{1,4}){3,8}\b/.exec(rest);
      if (iban) return [iban[0].length, `the one ending in ${last4(iban[0])}`];
      const m = /^[0-9]+(?:[ -][0-9]+)*/.exec(rest);
      return m && digitCount(m[0]) >= 5 && !alnumAt(rest, m[0].length) ? [m[0].length, `the one ending in ${last4(m[0])}`] : null;
    }
  }
}

const KIND_OF: Record<Kw, RedactionKind> = { secret: "pin/code", password: "password", id: "id", account: "account" };

function redactKeywords(text: string, kinds: RedactionKind[]): string {
  let s = text;
  for (const [kind, trig] of TRIGGERS) {
    const hits: Hit[] = [];
    let lastEnd = 0;
    for (const c of s.matchAll(trig)) {
      const start = c.index!;
      const end = start + c[0].length;
      if (start < lastEnd) continue;
      if ((kind === "secret" || kind === "id") && EXEMPT_BEFORE.test(s.slice(Math.max(0, start - 24), start))) continue;
      const t = token(kind, s.slice(end), c.groups?.ex !== undefined);
      if (t) {
        hits.push([end, end + t[0], t[1]]);
        lastEnd = end + t[0];
        kinds.push(KIND_OF[kind]);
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

/** The text with every secret replaced, and the kinds taken out (for a debug line: never values). */
export function redactForSpeech(text: string): { text: string; kinds: RedactionKind[] } {
  const kinds: RedactionKind[] = [];
  const s = redactBareIds(redactKeywords(redactCards(text, kinds), kinds), kinds);
  return { text: s, kinds };
}

/** `redactForSpeech`'s text only: what a TTS engine may hear. */
export function speechSafe(text: string): string {
  return redactForSpeech(text).text;
}

/** A sensitive word right before a streamed chunk's cut ("the door code is:") means the value
 * comes in the NEXT chunk, where its trigger is gone: the cut has to wait. */
const TRIGGER_AT_END = /\b(?:pin|passcode|cvv|cvc|otp|code|password|passphrase|passport|licen[cs]e|health\s+card|ohip|SIN|SSN|ID|social\s+insurance|social\s+security|account|acct|iban|routing|card)\b(?:\s+(?:number|num|no\.?|#))?(?:\s+(?:is|was|will\s+be|reads))?\s*[:,;=-]?\s*$/i;

export function endsOnSensitiveTrigger(chunk: string): boolean {
  return TRIGGER_AT_END.test(chunk);
}
