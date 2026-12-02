/**
 * Gabagoul's implementation of the Director adapter (adapter.ts). The ONLY Director file allowed to
 * reach Gabagoul itself for the "Talk it through" feature: native commands, the phone → PC inbox
 * path, Gabagoul's Settings store and its speech-to-text. A standalone Scene Reader replaces this
 * file with its own; nothing else in the Director changes (adapter-boundary.test.ts holds the line).
 *
 *  - briefAssistant: `director_brief_turn` (director_brief.rs). On the desktop a native command; on
 *    the phone the same command runs on the PC through the Director inbox (remote.ts, allowlisted
 *    in Python / Rust / TS), so the Gemini key never leaves the PC.
 *  - model: the Director's own turn (director-chat.ts → director_turn).
 *  - storage: the Director store's project / manifest calls; the shot list goes through
 *    `applyDirectorActions` with a `populate_shot_list`, the exact path a Director reply takes.
 *  - media: the app's tap-to-record mic (Language Hub recorder, mic gate included) and Whisper
 *    (`transcribeWav`: the PC's Whisper, the gateway's on the phone). Never Tony's turn path.
 */
import { useState } from "react";
import { xcmd } from "@/lib/native-ext";
import { useSettings } from "@/stores/settings";
import { transcribeWav } from "@/features/voice/engines";
import { useRecorder } from "@/features/language/audio";
import { registerDirectorAdapter, type Dictation, type DirectorAdapter } from "./adapter";
import type { BriefProvider, BriefTurnRequest, BriefTurnResult } from "./brief-contract";
import { directorViaDesktop, viaDesktop } from "./remote";
import { applyDirectorActions, createProject, editManifest, flushSave, updateProject, useDirector } from "./director-store";
import { sendDirectorTurn } from "./director-chat";
import { withTimeout } from "./with-timeout";
import { useToasts } from "@/features/reminders/notify";

/** Attach limits: the PC sends up to 4 MB to Gemini; the phone's inbox payload caps far lower. */
export const DESKTOP_ATTACH_BYTES = 4 * 1024 * 1024;
export const PHONE_ATTACH_BYTES = 150 * 1024;

export const briefProviderSetting = (): BriefProvider => (useSettings.getState().director?.briefAssistant === "local" ? "local" : "gemini");

function briefTurn(req: BriefTurnRequest): Promise<BriefTurnResult> {
  if (directorViaDesktop()) return viaDesktop<BriefTurnResult>("director_brief_turn", { req: req as unknown as Record<string, unknown> });
  return xcmd("director_brief_turn", { req });
}

/** How long the panel waits for Whisper on one clip (the recorder caps a clip at 90 s). */
export const TRANSCRIBE_TIMEOUT_MS = 45_000;
export const TRANSCRIBE_TIMEOUT_MESSAGE = "Speech-to-text took too long. Try again, or type it.";

function useGabagoulDictation(onAutoStop?: (text: string | null) => void): Dictation {
  const [transcribing, setTranscribing] = useState(false);
  const toText = async (wav: Uint8Array | null): Promise<string | null> => {
    if (!wav) return null;
    setTranscribing(true);
    try {
      return (await withTimeout(transcribeWav(wav), TRANSCRIBE_TIMEOUT_MS, TRANSCRIBE_TIMEOUT_MESSAGE)).trim() || null;
    } finally {
      setTranscribing(false);
    }
  };
  // The recorder's 90 s safety cap ends a forgotten recording itself: transcribe that clip too.
  const rec = useRecorder((wav) => {
    toText(wav)
      .then((t) => onAutoStop?.(t))
      .catch(() => onAutoStop?.(null));
  });
  return {
    state: transcribing ? "transcribing" : rec.state,
    level: rec.level,
    start: rec.start,
    stop: async () => toText(await rec.stop()),
  };
}

export const gabagoulDirectorAdapter: DirectorAdapter = {
  briefAssistant: {
    provider: briefProviderSetting,
    turn: briefTurn,
    maxAttachBytes: () => (directorViaDesktop() ? PHONE_ATTACH_BYTES : DESKTOP_ATTACH_BYTES),
  },
  model: {
    turn: async (text) => {
      await sendDirectorTurn(text);
    },
  },
  storage: {
    createProject: async (title, quick) => {
      const p = await createProject(title, quick);
      return useDirector.getState().slug === p.slug ? p.slug : null;
    },
    saveManifest: async (edit) => {
      if (!useDirector.getState().manifest) return false;
      editManifest(edit);
      return flushSave();
    },
    saveBrief: (brief) => updateProject({ brief }),
    fillShotList: async (slots) => {
      const slug = useDirector.getState().slug;
      if (!slug || !useDirector.getState().manifest) return false;
      await applyDirectorActions([{ type: "populate_shot_list", slots }], slug);
      return flushSave();
    },
  },
  media: { useDictation: useGabagoulDictation },
  notify: (message) => useToasts.getState().push({ title: "Talk it through", body: message, tone: "error" }),
};

/** Called once by the host when the Director page loads. */
export function registerGabagoulDirectorAdapter(): void {
  registerDirectorAdapter(gabagoulDirectorAdapter);
}
