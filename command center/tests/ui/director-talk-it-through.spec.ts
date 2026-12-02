/**
 * Director "Talk it through" against a faked desktop bridge (the director-suite-p6.spec.ts pattern):
 * the brief model (`director_brief_turn`) is mocked, so nothing reaches Google or a model. Checks:
 * the Google notice, at most the mocked question, the editable brief (rename, add, reorder, remove),
 * Send to Director creating the project with the TikTok outputs and filling the shot list
 * deterministically (no Director turn sent), the fallback to the typed start when Gemini has no key,
 * and the layout at 360 px and desktop width with no sideways scroll.
 */
import { expect, test, type Page } from "@playwright/test";

const T = "2026-12-02T00:00:00Z";
const WORDS = "a 30-second TikTok about my new pendant, moody, close-ups";
const BRIEF = {
  questions: [],
  brief: {
    title: "New pendant",
    format: "tiktok",
    aspect: "9:16",
    lengthSec: 30,
    tone: "moody",
    shots: [
      { label: "Hook", framing: "closeup", action: "Light catches the stone", targetSec: 3 },
      { label: "Clasp", framing: "insert", action: "Fingers close the clasp", targetSec: 5 },
      { label: "On the neck", framing: "closeup", action: "It settles", targetSec: 8 },
    ],
    captions: true,
    notes: "dark lo-fi beat",
  },
};

async function fakeDesktop(page: Page, brief: "question-then-brief" | "no-key") {
  await page.addInitScript(
    ({ T, brief, BRIEF }) => {
      const calls: { cmd: string; args: unknown }[] = [];
      const w = window as unknown as Record<string, unknown>;
      w.__calls = calls;
      let cb = 0;
      let turns = 0;
      let p: Record<string, unknown> | null = null;
      let m: Record<string, unknown> & { revision: number } = {
        version: 2, project: "demo", revision: 1, clips: [], audio: [], clipAudioVolume: 1,
        output: { aspect: "16:9", loudnessLufs: -16, maxSizeMb: null, name: "demo" },
        shotList: [], updatedBy: "nic", updatedAt: T,
        captions: { enabled: false, style: "clean", position: "lower", maxWordsPerLine: 4 }, color: { preset: "none", strength: 0.5 },
        outputs: [{ platform: "custom", aspect: "16:9", loudnessLufs: -16, maxSizeMb: null, maxSec: null }],
        notes: [],
      };
      const ready = { enabled: true, healthy: true, tools: 4, error: null };
      w.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
        transformCallback: () => ++cb,
        unregisterCallback: () => undefined,
        convertFileSrc: (x: string) => x,
        invoke: async (cmd: string, args: Record<string, unknown>) => {
          calls.push({ cmd, args });
          switch (cmd) {
            case "plugin:event|listen":
              return ++cb;
            case "security_status":
              return { enabled: false, hardLocked: false, hardLockReason: null, pinSet: false, pinMinLength: 6, biometricAvailable: false, companionEnabled: false, companionPaired: false, companionDevice: false, platform: "windows", deviceId: "test", session: { locked: false }, modules: [], idleLockMinutes: 0, reauthMinutes: 0, elevationIdleMinutes: 0, elevationMaxMinutes: 0, now: Math.floor(Date.now() / 1000) };
            case "director_brief_turn": {
              if (brief === "no-key") throw "NO_KEY: add a Gemini API key in Settings";
              turns++;
              const raw = turns === 1 ? JSON.stringify({ questions: ["Any music in mind?"], brief: null }) : JSON.stringify(BRIEF);
              return { raw, provider: "gemini", providerId: "gemini:mock", latencyMs: 5 };
            }
            case "media_projects":
              return p ? [p] : [];
            case "media_project_create":
              p = { slug: "new-pendant", title: args.title, status: "brief", root: "C:\\media\\projects\\new-pendant", createdAt: T, updatedAt: T, source: { from: "suite", refId: null, brief: null }, speed: "rough", brief: null, review: { rounds: [], openDecisions: [] } };
              m = { ...m, project: "new-pendant" };
              return p;
            case "media_project_get":
              return { project: p, assets: [], manifest: m, renders: [] };
            case "media_project_update":
              p = { ...p, ...(args.brief ? { brief: args.brief } : {}) };
              return p;
            case "media_manifest_save":
              m = { ...(args.manifest as typeof m), revision: m.revision + 1 };
              return m;
            case "director_turn":
              return { answer: "On it.", providerId: "test", latencyMs: 5, answeredBy: "director" };
            case "media_chat_log":
              return [];
            case "media_review_get":
              return { rounds: [], openDecisions: [] };
            case "media_deliverables_get":
              return [];
            case "media_readiness":
              return { shotcut: ready, mediaForge: ready, ffmpegFound: true };
            case "media_intake_status":
              return { inbox: "C:\\media\\projects\\new-pendant\\inbox", pending: 0, processing: null, lastError: null };
            case "gpu_slot_view":
              return { active: [], queuedForeground: 0, queuedBackground: 0, capacity: 1 };
            default:
              throw new Error(`not mocked: ${cmd}`);
          }
        },
      };
    },
    { T, brief, BRIEF },
  );
}

const calls = (page: Page, cmd: string) => page.evaluate((c) => (window as unknown as { __calls: { cmd: string; args: Record<string, unknown> }[] }).__calls.filter((x) => x.cmd === c), cmd);
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

for (const width of [1440, 360]) {
  test.describe(`Talk it through at ${width}px`, () => {
    test.skip(({ isMobile }) => !!isMobile, "runs in the desktop project at both widths");
    test.use({ viewport: { width, height: width === 360 ? 780 : 1000 } });

    test("talk, answer one question, edit the brief, send: shot list filled from the plan", async ({ page }) => {
      await fakeDesktop(page, "question-then-brief");
      await page.goto("/#/director");
      await page.getByRole("button", { name: "Talk it through" }).click();
      const panel = page.getByRole("region", { name: "Talk it through" });
      await expect(panel.getByRole("note")).toContainText("go to Google");
      await expect(panel.getByRole("button", { name: "Speak" })).toBeVisible();
      await expect(panel.getByRole("button", { name: "Attach a photo or PDF" })).toBeVisible();

      await panel.getByRole("textbox", { name: "Tell the brief assistant" }).fill(WORDS);
      await panel.getByRole("button", { name: "Send", exact: true }).click();
      await expect(panel.getByText("Any music in mind?")).toBeVisible();
      await panel.getByRole("textbox", { name: "Tell the brief assistant" }).fill("dark lo-fi");
      await panel.getByRole("button", { name: "Send", exact: true }).click();

      const form = panel.getByRole("form", { name: "Brief" });
      await expect(form.getByRole("textbox", { name: "Brief title" })).toHaveValue("New pendant");
      await expect(form.getByRole("combobox", { name: "Format" })).toHaveValue("tiktok");
      await expect(form.getByRole("combobox", { name: "Aspect ratio" })).toHaveValue("9:16");
      expect(await noSidewaysScroll(page)).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`talk-brief-${width}.png`), fullPage: true });

      // Edit: rename shot 1, add a shot, move it up, remove "Clasp".
      await form.getByRole("textbox", { name: "Shot 1 name" }).fill("Hook: the glint");
      await form.getByRole("button", { name: "Add shot" }).click();
      await form.getByRole("textbox", { name: "Shot 4 name" }).fill("Outro");
      await form.getByRole("button", { name: "Move shot 4 up" }).click();
      await form.getByRole("button", { name: "Remove shot 2" }).click();
      expect(await calls(page, "media_project_create")).toHaveLength(0); // nothing before Send

      await form.getByRole("button", { name: "Send to Director" }).click();
      await expect.poll(async () => (await calls(page, "media_project_create")).map((c) => c.args)).toEqual([{ title: "New pendant" }]);
      await expect
        .poll(async () => ((await calls(page, "media_manifest_save")).at(-1)?.args.manifest as { shotList?: { label: string }[] } | undefined)?.shotList?.map((s) => s.label))
        .toEqual(["Hook: the glint", "Outro", "On the neck"]);
      const last = (await calls(page, "media_manifest_save")).at(-1)?.args.manifest as { outputs: { platform: string; aspect: string }[]; captions: { enabled: boolean }; shotList: { framing: string | null; phoneTips: string[] }[] };
      expect(last.outputs.map((o) => [o.platform, o.aspect])).toEqual([["tiktok", "9:16"]]);
      expect(last.captions.enabled).toBe(true);
      expect(last.shotList[0].phoneTips[0]).toBe("Hold the phone upright");
      const brief = (await calls(page, "media_project_update")).at(-1)?.args.brief as Record<string, unknown>;
      expect(brief).toMatchObject({ idea: `${WORDS}\ndark lo-fi`, platform: "tiktok", aspect: "9:16", lengthSec: 30, tone: "moody" });
      // The Director gets a plan, not a prompt to guess from: no Director turn was sent.
      expect(await calls(page, "director_turn")).toHaveLength(0);
      // Only Nic's words went to the brief model; no file.
      for (const c of await calls(page, "director_brief_turn")) expect((c.args.req as { attachment: unknown }).attachment).toBeNull();
      // The project is open with the shot list: Nic can carry on to recording.
      await expect(page.getByText("Hook: the glint").first()).toBeVisible();
      expect(await noSidewaysScroll(page)).toBe(true);
      await page.screenshot({ path: test.info().outputPath(`talk-sent-${width}.png`), fullPage: true });
    });

    test("no Gemini key: a plain message, then the typed start opens (no endless spinner)", async ({ page }) => {
      await fakeDesktop(page, "no-key");
      await page.goto("/#/director");
      await page.getByRole("button", { name: "Talk it through" }).click();
      const panel = page.getByRole("region", { name: "Talk it through" });
      await panel.getByRole("textbox", { name: "Tell the brief assistant" }).fill(WORDS);
      await panel.getByRole("button", { name: "Send", exact: true }).click();
      await expect(panel.getByRole("alert")).toContainText("There's no Gemini key yet");
      await expect(panel.getByText("Thinking…")).toBeHidden();
      await panel.getByRole("button", { name: "Use the typed start" }).click();
      await expect(page.getByRole("region", { name: "Talk it through" })).toBeHidden();
      await expect(page.getByRole("group", { name: "Presets" }).getByRole("textbox").first()).toBeVisible();
      expect(await noSidewaysScroll(page)).toBe(true);
    });
  });
}
