/**
 * The Director Suite's one way in and out (AGENTS.md "Director Suite Rule: Self-Contained").
 *
 * The Director must ship inside a standalone Scene Reader later, so new Director code never calls
 * the host app directly: no native commands, gateway fetches, inbox posts, Tony dispatch, NetBird
 * addresses or host paths. It asks this adapter instead. The host registers one implementation at
 * start (Gabagoul: `adapter-gabagoul.ts`; a standalone Scene Reader supplies its own).
 *
 * Four parts:
 *  - briefAssistant: the "Talk it through" brief model (Gemini or Local, picked in the host's
 *    Settings), one structured-output turn at a time (brief-contract.ts holds the JSON contract).
 *  - model: the Director's own chat turn.
 *  - storage: projects and manifests (create, save the brief, save the manifest, fill the shot list).
 *  - media: the microphone (dictation to text through the host's speech-to-text), and staging a
 *    file picked on this device into a project (the phone sends it to the PC, resumable).
 *
 * Pure of React and of the host: tests register a fake (`registerDirectorAdapter`).
 */
import type { AssetRole, CreativeBrief, DirectorAction, MediaAsset, TimelineManifest } from "./contract";
import type { BriefProvider, BriefTurnRequest, BriefTurnResult } from "./brief-contract";
import type { QuickStart } from "./manifest";

export type { BriefProvider };

/** One shot-list slot exactly as a Director `populate_shot_list` carries it. */
export type ShotListSlot = Extract<DirectorAction, { type: "populate_shot_list" }>["slots"][number];

/** What the mic in the brief panel is doing. */
export type DictationState = "idle" | "starting" | "recording" | "transcribing";

/** One tap-to-talk dictation: `start` opens the mic, `stop` closes it and resolves with the text
 * (null when nothing usable was heard). Never Tony's turn path: the words come back to the panel. */
export interface Dictation {
  state: DictationState;
  /** 0–1 mic level while recording (for a small meter). */
  level: number;
  start(): Promise<void>;
  stop(): Promise<string | null>;
}

export interface DirectorAdapter {
  briefAssistant: {
    /** The provider picked in the host's Settings ("Brief assistant: Gemini / Local"). */
    provider(): BriefProvider;
    /** One brief-model turn. Rejects with a plain sentence (or a `NO_KEY:` / `OFFLINE:` / `BUSY:` code). */
    turn(req: BriefTurnRequest): Promise<BriefTurnResult>;
    /** Largest file Nic may attach on purpose, in bytes (0 = attaching is off here). */
    maxAttachBytes(): number;
  };
  model: {
    /** One Director chat turn in the open project (the Director's own model, not Tony's). */
    turn(text: string): Promise<void>;
  };
  storage: {
    /** Create and open a project; its slug, or null when it didn't open. */
    createProject(title: string, quick: QuickStart): Promise<string | null>;
    /** Edit the open project's manifest and save it; false when the save failed. */
    saveManifest(edit: (m: TimelineManifest) => TimelineManifest): Promise<boolean>;
    /** Save the open project's brief; false when it failed. */
    saveBrief(brief: CreativeBrief): Promise<boolean>;
    /** Fill the open project's shot list exactly as a Director `populate_shot_list` does, then save. */
    fillShotList(slots: ShotListSlot[]): Promise<boolean>;
  };
  media: {
    /** React hook: the panel's mic. Same hook every render (the adapter never changes mid-session).
     * `onAutoStop`: the host's safety cap ended a forgotten recording; its text (null when nothing
     * usable was heard) comes here instead of being dropped. */
    useDictation(onAutoStop?: (text: string | null) => void): Dictation;
    /** Stage one file picked on this device into a project's raw/ folder and return the new asset.
     * Used where the project lives on another machine (the phone: the file goes to the PC in
     * pieces and picks up where it stopped after a dropped connection or a Retry). `onProgress`
     * gets bytes sent and the total. `signal` cancels (the half-sent file is dropped). Rejects
     * with a plain sentence. */
    uploadForStaging(slug: string, file: File, role: AssetRole, onProgress?: (sent: number, total: number) => void, signal?: AbortSignal): Promise<MediaAsset>;
    /** Cancel on an upload that already stopped (nothing is sending): drop what the other machine
     * holds for this file. Best effort; never rejects. */
    dropUploadForStaging(slug: string, file: File): Promise<void>;
  };
  /** A short note the host shows outside the panel (a toast): used when the panel has already
   * closed because the project opened, so a later failure is never silent. */
  notify(message: string): void;
  /** Where the projects live when it isn't this device (Gabagoul's phone app: the PC). Optional:
   * a host without it keeps everything on this device and none of this is used. */
  remote?: DirectorRemote;
}

/** The projects, their files and the Director's work live on another machine. */
export interface DirectorRemote {
  /** True when they do (now). The UI then hides what only works on that machine (reveal a
   * folder, its file paths as text, its file dialogs) and fetches thumbnails through `thumbnail`. */
  active(): boolean;
  /** One asset's bin thumbnail as a `data:` URL; null when it has none. Reads only. Rejects with a
   * plain sentence when the other machine can't be asked. */
  thumbnail(slug: string, assetId: string): Promise<string | null>;
  /** Run `fn` when the connection to that machine comes back after a drop (the host debounces a
   * flapping link). Returns the unsubscribe function. */
  onReconnect(fn: () => void): () => void;
  /** Whether a failure message means the connection, not the work itself (only then may a READ
   * be repeated quietly; a write never is). Pure. */
  isConnectionError(message: string): boolean;
}

/** Shown when no host registered an adapter (the panel falls back to the typed start). */
export const NO_ADAPTER_MESSAGE = "The brief assistant isn't connected in this app.";

let current: DirectorAdapter | null = null;

/** The host calls this once at start (a second call replaces the first: tests). */
export function registerDirectorAdapter(a: DirectorAdapter | null): void {
  current = a;
}

/** The registered adapter, or null before the host registered one. */
export function directorAdapter(): DirectorAdapter | null {
  return current;
}

/** The registered adapter; throws `NO_ADAPTER_MESSAGE` when none is. */
export function requireDirectorAdapter(): DirectorAdapter {
  if (!current) throw new Error(NO_ADAPTER_MESSAGE);
  return current;
}

