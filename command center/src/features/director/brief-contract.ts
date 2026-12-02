/**
 * "Talk it through": the brief model's contract (pure).
 *
 * One JSON shape for both providers (Gemini and Local), so the panel never changes when Nic flips
 * Settings → "Brief assistant". Gemini gets `BRIEF_SCHEMA` as its response schema; the local model
 * gets the same schema in its instructions. Either way the reply is parsed and validated here, and
 * nothing the model says is trusted until it passes `parseBriefReply`.
 *
 * The model asks at most `MAX_QUESTIONS` short questions in the whole conversation, and only when
 * something important is missing (platform, length, tone, shots, captions). Past the cap it must
 * answer with the brief.
 */
import type { Aspect, Framing } from "./contract";
import { ASPECTS, FRAMINGS } from "./manifest";

export type BriefProvider = "gemini" | "local";
/** The formats a brief can name (the Director's platforms, without "custom"). */
export const BRIEF_FORMATS = ["tiktok", "reels", "shorts", "youtube", "ig_feed", "self_tape"] as const;
export type BriefFormat = (typeof BRIEF_FORMATS)[number];

export const MAX_QUESTIONS = 3;
export const MAX_BRIEF_SHOTS = 12;
export const MAX_QUESTION_CHARS = 200;
/** Each chat line the model sees (Nic's words are clipped here, never paraphrased). */
export const MAX_LINE_CHARS = 2000;
export const MAX_TURNS = 12;

export interface BriefShot {
  label: string;
  framing: Framing | null;
  /** What happens in the shot. */
  action: string;
  targetSec: number | null;
}

/** The one-screen brief Nic edits. Becomes the Director's structured plan (brief-plan.ts). */
export interface BriefPlan {
  title: string;
  format: BriefFormat;
  aspect: Aspect;
  lengthSec: number;
  tone: string;
  shots: BriefShot[];
  captions: boolean;
  /** Music or style notes. */
  notes: string;
}

export type BriefReply = { kind: "questions"; questions: string[] } | { kind: "brief"; brief: BriefPlan };

/** One line of the panel's chat. */
export interface BriefChatLine {
  role: "nic" | "assistant";
  text: string;
}

/** A file Nic attached on purpose (never added by the app). */
export interface BriefAttachment {
  name: string;
  mime: string;
  dataBase64: string;
}

/** What the adapter sends to the brief model (wire shape of `director_brief_turn`). */
export interface BriefTurnRequest {
  provider: BriefProvider;
  system: string;
  messages: { role: "user" | "model"; text: string }[];
  /** The JSON response schema (Gemini's responseSchema; the local model gets it in `system`). */
  schema: Record<string, unknown>;
  attachment: BriefAttachment | null;
}

export interface BriefTurnResult {
  /** The model's raw text (JSON when it behaves); parsed by `parseBriefReply`. */
  raw: string;
  provider: BriefProvider;
  providerId: string;
  latencyMs: number;
}

/** File types Nic may attach (images and PDFs only; never video or audio). */
export const ATTACH_MIMES = ["image/png", "image/jpeg", "image/webp", "application/pdf"] as const;

export const FORMAT_LABEL: Record<BriefFormat, string> = {
  tiktok: "TikTok",
  reels: "Instagram Reel",
  shorts: "YouTube Short",
  youtube: "YouTube video",
  ig_feed: "Instagram feed post",
  self_tape: "Self-tape audition",
};

/** Each format's default aspect, length and captions (when the model or Nic leaves one out). */
export const FORMAT_DEFAULTS: Record<BriefFormat, { aspect: Aspect; lengthSec: number; captions: boolean }> = {
  tiktok: { aspect: "9:16", lengthSec: 25, captions: true },
  reels: { aspect: "9:16", lengthSec: 30, captions: true },
  shorts: { aspect: "9:16", lengthSec: 45, captions: true },
  youtube: { aspect: "16:9", lengthSec: 300, captions: true },
  ig_feed: { aspect: "4:5", lengthSec: 30, captions: true },
  self_tape: { aspect: "16:9", lengthSec: 90, captions: false },
};

/** Gemini response schema (OpenAPI subset). The local model gets the same object as text. */
export const BRIEF_SCHEMA: Record<string, unknown> = {
  type: "OBJECT",
  properties: {
    questions: { type: "ARRAY", items: { type: "STRING" }, description: "Short questions for Nic; empty when the brief is given." },
    brief: {
      type: "OBJECT",
      nullable: true,
      properties: {
        title: { type: "STRING" },
        format: { type: "STRING", enum: [...BRIEF_FORMATS] },
        aspect: { type: "STRING", enum: [...ASPECTS] },
        lengthSec: { type: "NUMBER" },
        tone: { type: "STRING" },
        shots: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              label: { type: "STRING" },
              framing: { type: "STRING", enum: [...FRAMINGS], nullable: true },
              action: { type: "STRING" },
              targetSec: { type: "NUMBER", nullable: true },
            },
            required: ["label", "action"],
          },
        },
        captions: { type: "BOOLEAN" },
        notes: { type: "STRING", description: "Music or style notes." },
      },
      required: ["title", "format", "aspect", "lengthSec", "tone", "shots", "captions", "notes"],
    },
  },
  required: ["questions"],
};

/** How many questions the model has asked so far (pure): the assistant's question lines. */
export const questionsAsked = (chat: BriefChatLine[]): number => chat.filter((l) => l.role === "assistant").reduce((n, l) => n + l.text.split("\n").filter((q) => q.trim()).length, 0);

/** The brief model's instructions (pure). `left`: questions it may still ask (0 = brief now). */
export function briefSystemPrompt(left: number, provider: BriefProvider): string {
  const ask =
    left > 0
      ? `You may ask at most ${left} more short question${left === 1 ? "" : "s"}, and only if something important is missing: platform, length, tone, shots or captions. If Nic said enough, or a sensible default exists, do not ask: give the brief.`
      : "Do not ask anything more. Give the brief now, filling any gap with a sensible default.";
  const lines = [
    "You help Nic turn a spoken idea into a short video brief for his Director app.",
    ask,
    "Keep Nic's intent. Never invent products, people or places he didn't mention.",
    `Formats: ${BRIEF_FORMATS.join(", ")} (self_tape = an acting audition: a slate then the take, 16:9, no captions).`,
    "Shots: 3 to 8 for short videos, each with a short label, a framing (wide, medium, mcu, closeup, insert, overhead, pov) and what happens. Seconds per shot should add up to about the length.",
    'Reply with ONE JSON object and nothing else: {"questions": [...], "brief": {...} or null}. When you ask, brief is null. When you give the brief, questions is [].',
  ];
  if (provider === "local") lines.push(`The JSON must follow this schema:\n${JSON.stringify(BRIEF_SCHEMA)}`);
  return lines.join("\n");
}

/** The request for one turn (pure). Only Nic's words and the assistant's own questions go, plus a
 * file only when Nic attached one on purpose. */
export function briefRequest(provider: BriefProvider, chat: BriefChatLine[], attachment: BriefAttachment | null = null): BriefTurnRequest {
  const left = Math.max(0, MAX_QUESTIONS - questionsAsked(chat));
  const messages = chat
    .filter((l) => l.text.trim())
    .slice(-MAX_TURNS)
    .map((l) => ({ role: l.role === "nic" ? ("user" as const) : ("model" as const), text: l.text.trim().slice(0, MAX_LINE_CHARS) }));
  return { provider, system: briefSystemPrompt(left, provider), messages, schema: BRIEF_SCHEMA, attachment };
}

export class BriefContractError extends Error {}

/** The first JSON object in a reply (pure): fences and chatter around it are ignored. */
export function extractJson(raw: string): unknown {
  const t = raw.replace(/```(?:json)?/gi, "").trim();
  const start = t.indexOf("{");
  const end = t.lastIndexOf("}");
  if (start < 0 || end <= start) throw new BriefContractError("no JSON in the reply");
  try {
    return JSON.parse(t.slice(start, end + 1));
  } catch {
    throw new BriefContractError("the reply's JSON doesn't parse");
  }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const text = (v: unknown, max: number): string => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const tenth = (n: number) => Math.round(n * 10) / 10;

const FORMAT_ALIASES: Record<string, BriefFormat> = {
  tiktok: "tiktok",
  reel: "reels",
  reels: "reels",
  instagram: "reels",
  instagram_reel: "reels",
  shorts: "shorts",
  short: "shorts",
  youtube_short: "shorts",
  youtube: "youtube",
  youtube_long: "youtube",
  ig_feed: "ig_feed",
  instagram_feed: "ig_feed",
  self_tape: "self_tape",
  selftape: "self_tape",
  audition: "self_tape",
};

/** A format name as the model may spell it (pure); null when unknown. */
export function formatOf(v: unknown): BriefFormat | null {
  if (typeof v !== "string") return null;
  const k = v.trim().toLowerCase().replace(/[\s-]+/g, "_");
  return FORMAT_ALIASES[k] ?? null;
}

/** One shot, cleaned (pure); null when it has no label. */
export function cleanShot(v: unknown): BriefShot | null {
  if (!isObj(v)) return null;
  const label = text(v.label, 80);
  if (!label) return null;
  const framing = typeof v.framing === "string" && (FRAMINGS as readonly string[]).includes(v.framing) ? (v.framing as Framing) : null;
  const sec = typeof v.targetSec === "number" && Number.isFinite(v.targetSec) && v.targetSec > 0 ? tenth(clamp(v.targetSec, 0.5, 600)) : null;
  return { label, framing, action: text(v.action, 500), targetSec: sec };
}

/** A brief object, validated and defaulted (pure). Throws `BriefContractError` when the format is
 * missing or unknown (the one field there is no safe default for). */
export function cleanBrief(v: unknown): BriefPlan {
  if (!isObj(v)) throw new BriefContractError("the brief must be an object");
  const format = formatOf(v.format);
  if (!format) throw new BriefContractError(`unknown format "${String(v.format ?? "")}"`);
  const d = FORMAT_DEFAULTS[format];
  const aspect = typeof v.aspect === "string" && (ASPECTS as readonly string[]).includes(v.aspect) ? (v.aspect as Aspect) : d.aspect;
  const len = typeof v.lengthSec === "number" && Number.isFinite(v.lengthSec) && v.lengthSec > 0 ? tenth(clamp(v.lengthSec, 5, 600)) : d.lengthSec;
  const shots = (Array.isArray(v.shots) ? v.shots : [])
    .map(cleanShot)
    .filter((s): s is BriefShot => !!s)
    .slice(0, MAX_BRIEF_SHOTS);
  return {
    title: text(v.title, 80) || FORMAT_LABEL[format],
    format,
    aspect,
    lengthSec: len,
    tone: text(v.tone, 120),
    shots,
    captions: typeof v.captions === "boolean" ? v.captions : d.captions,
    notes: text(v.notes, 300),
  };
}

/**
 * The model's reply, validated (pure). A brief wins over questions. Questions are trimmed to what
 * the cap still allows (`asked` so far); questions past the cap, an empty reply or a broken one
 * throw `BriefContractError` (the panel then falls back to the typed start).
 */
export function parseBriefReply(raw: string, asked: number): BriefReply {
  const o = extractJson(raw);
  if (!isObj(o)) throw new BriefContractError("the reply must be a JSON object");
  if (o.brief !== undefined && o.brief !== null) return { kind: "brief", brief: cleanBrief(o.brief) };
  const qs = (Array.isArray(o.questions) ? o.questions : [])
    .map((q) => text(q, MAX_QUESTION_CHARS))
    .filter(Boolean);
  if (!qs.length) throw new BriefContractError("the reply has neither questions nor a brief");
  const left = MAX_QUESTIONS - asked;
  if (left <= 0) throw new BriefContractError("it kept asking questions after the limit");
  return { kind: "questions", questions: qs.slice(0, left) };
}
