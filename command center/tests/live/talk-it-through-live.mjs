/**
 * LIVE check of Director "Talk it through" (not part of any test suite; needs the desktop app, the
 * gateway and a Gemini key on the PC). The real page runs in Chromium; every Director command the
 * page sends goes to the PC through the gateway's Director inbox, exactly the phone's path, so the
 * brief turns reach real Gemini and the project is really created and saved on the PC. Commands
 * the phone can't send (security, GPU, etc.) are answered locally with harmless values.
 *
 *   node tests/live/talk-it-through-live.mjs <tiktok|selftape> [baseUrl] [outDir]
 *
 * The gateway token is read from the repo's data folder and never reaches the page.
 */
import { chromium } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

const which = process.argv[2] || "tiktok";
const BASE = process.argv[3] || "http://127.0.0.1:1466";
const OUT = process.argv[4] || ".";
mkdirSync(OUT, { recursive: true });
const ROOT = process.env.AGENTIC_OS_ROOT || "G:/agentic os";
const GATEWAY = process.env.GATEWAY_URL || "http://127.0.0.1:8080";
const TOKEN = readFileSync(join(ROOT, "data/command-center/gateway.token"), "utf8").trim();

const SCENARIOS = {
  tiktok: {
    opening: "a 30-second TikTok about my new pendant, moody, close-ups",
    answers: ["Short captions, yes. Slow dark music. Shots: the pendant on black velvet, me putting it on, light catching the stone.", "Whatever you think works best."],
  },
  vague: {
    opening: "I want to make a video about my pendant",
    answers: ["TikTok, about 20 seconds, moody and dark, close-ups of it on my neck, short captions.", "Whatever you think works best."],
  },
  selftape: {
    opening: "I've got a self-tape audition for a drama, one scene about two minutes, I play a nurse on a night shift",
    answers: ["Just a slate then the scene in a medium close-up, plain wall behind me, natural light, no captions.", "Whatever you think works best."],
  },
};

async function inbox(cmd, args, capMs) {
  const h = { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" };
  const post = await fetch(`${GATEWAY}/api/os/inbox`, { method: "POST", headers: h, body: JSON.stringify({ kind: "director", payload: { cmd, args } }) });
  if (post.status === 400) return { local: true };
  if (!post.ok) throw new Error(`inbox ${post.status}`);
  const { id } = await post.json();
  const t0 = Date.now();
  let seq = 0;
  while (Date.now() - t0 < capMs) {
    const r = await (await fetch(`${GATEWAY}/api/os/inbox/${id}?wait=20&after=${seq}`, { headers: h })).json();
    seq = r.partialSeq ?? seq;
    if (["done", "error", "expired", "cancelled"].includes(r.status)) {
      const res = r.result ?? {};
      if (!res.ok) return { error: String(res.error ?? r.status) };
      return { value: res.result?.value ?? res.result };
    }
  }
  return { error: "timeout" };
}

const log = [];
const browser = await chromium.launch({ channel: "msedge" });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.on("pageerror", (e) => log.push(`pageerror: ${e.message}`));
await page.exposeFunction("__bridge", async (cmd, args) => {
  const t0 = Date.now();
  const r = await inbox(cmd, args ?? {}, cmd === "director_brief_turn" || cmd === "director_turn" ? 180_000 : 30_000);
  const entry = { cmd, secs: (Date.now() - t0) / 1000 };
  if (cmd === "director_brief_turn" && r.value) Object.assign(entry, { providerId: r.value.providerId, latencyMs: r.value.latencyMs });
  if (r.error) entry.error = r.error;
  if (r.local) entry.local = true;
  log.push(JSON.stringify(entry));
  return r;
});
await page.addInitScript(() => {
  let cb = 0;
  const local = (cmd) => {
    switch (cmd) {
      case "plugin:event|listen":
        return ++cb;
      case "security_status":
        return { enabled: false, hardLocked: false, hardLockReason: null, pinSet: false, pinMinLength: 6, biometricAvailable: false, companionEnabled: false, companionPaired: false, companionDevice: false, platform: "windows", deviceId: "live-check", session: { locked: false }, modules: [], idleLockMinutes: 0, reauthMinutes: 0, elevationIdleMinutes: 0, elevationMaxMinutes: 0, now: Math.floor(Date.now() / 1000) };
      case "gpu_slot_view":
        return { active: [], queuedForeground: 0, queuedBackground: 0, capacity: 1 };
      default:
        return null;
    }
  };
  window.__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main" } },
    transformCallback: () => ++cb,
    unregisterCallback: () => undefined,
    convertFileSrc: (x) => x,
    invoke: async (cmd, args) => {
      if (cmd.startsWith("plugin:") || cmd === "security_status" || cmd === "gpu_slot_view") return local(cmd);
      if (!cmd.startsWith("media_") && !cmd.startsWith("director_")) return local(cmd);
      const r = await window.__bridge(cmd, args);
      if (r.local) return local(cmd);
      if (r.error) throw r.error;
      return r.value;
    },
  };
});

const sc = SCENARIOS[which];
const result = { scenario: which, questions: [], ok: false };
try {
  await page.goto(`${BASE}/#/director`);
  await page.getByRole("button", { name: "Talk it through" }).click();
  const panel = page.getByRole("region", { name: "Talk it through" });
  result.notice = (await panel.getByRole("note").innerText()).trim();
  const box = panel.getByRole("textbox", { name: "Tell the brief assistant" });
  const form = panel.getByRole("form", { name: "Brief" });
  await box.fill(sc.opening);
  await panel.getByRole("button", { name: "Send", exact: true }).click();
  for (let i = 0; i < 4; i++) {
    // Wait for the reply: "Thinking…" shows while a turn runs.
    await page.waitForTimeout(400);
    await panel.getByText("Thinking…").waitFor({ state: "hidden", timeout: 120_000 });
    if (await form.isVisible().catch(() => false)) break;
    if ((await panel.getByRole("button", { name: "Use the typed start" }).count()) > 0) {
      result.failed = (await panel.innerText()).slice(0, 400);
      break;
    }
    const chatLines = await panel.getByRole("list", { name: "Brief chat" }).locator("li").allInnerTexts();
    result.questions.push(chatLines[chatLines.length - 1]);
    await box.fill(sc.answers[Math.min(i, sc.answers.length - 1)]);
    await panel.getByRole("button", { name: "Send", exact: true }).click();
    await page.waitForTimeout(1000);
  }
  await page.screenshot({ path: join(OUT, `${which}-brief.png`), fullPage: true });
  if (await form.isVisible().catch(() => false)) {
    result.brief = {
      title: await form.getByRole("textbox", { name: "Brief title" }).inputValue(),
      format: await form.getByRole("combobox", { name: "Format" }).inputValue(),
      aspect: await form.getByRole("combobox", { name: "Aspect ratio" }).inputValue(),
    };
    // Nic's edit: rename the title so the project is easy to spot (and delete later).
    await form.getByRole("textbox", { name: "Brief title" }).fill(`ZZ live ${which} ${result.brief.title}`.slice(0, 70));
    result.shotsShown = await form.getByRole("textbox", { name: /^Shot \d+ name$/ }).count();
    result.shotNames = await form.getByRole("textbox", { name: /^Shot \d+ name$/ }).evaluateAll((els) => els.map((e) => e.value));
    await panel.getByRole("button", { name: "Send to Director" }).click();
    // The project opens on the PC; the shot list is filled from the plan.
    const t0 = Date.now();
    let got = null;
    while (Date.now() - t0 < 60_000) {
      const list = await inbox("media_projects", {}, 20_000);
      const p = (list.value || []).find((x) => String(x.title).startsWith(`ZZ live ${which}`));
      if (p) {
        const g = await inbox("media_project_get", { slug: p.slug }, 20_000);
        const m = g.value?.manifest;
        if (m && (m.shotList || []).length) {
          got = { slug: p.slug, title: p.title, outputs: (m.outputs || []).map((o) => `${o.platform} ${o.aspect}`), captions: m.captions?.enabled, shots: m.shotList.map((s) => `${s.label} | ${s.framing} | ${s.targetSec}s`), briefIdea: g.value.project?.brief?.idea, tone: g.value.project?.brief?.tone };
          break;
        }
      }
      await page.waitForTimeout(1500);
    }
    result.onThePc = got;
    await page.waitForTimeout(2500);
    await page.screenshot({ path: join(OUT, `${which}-project.png`), fullPage: true });
    result.projectPage = (await page.locator("main").innerText().catch(() => "")).slice(0, 600);
    result.ok = !!got;
  }
} catch (e) {
  result.error = String(e?.message || e).slice(0, 500);
  await page.screenshot({ path: join(OUT, `${which}-error.png`), fullPage: true }).catch(() => undefined);
} finally {
  result.bridge = log;
  console.log(JSON.stringify(result, null, 1));
  await browser.close();
}
