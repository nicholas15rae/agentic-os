import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { endsOnSensitiveTrigger, luhn, onSpeechRedacted, redactForSpeech, speechSafe as safe } from "./speech-guard";
import { nextStreamChunk, sentences, stripForSpeech } from "./tts-text";

const same = (list: string[]) => {
  for (const t of list) expect(safe(t), t).toBe(t);
};

/** The case list shared with Rust (cargo) and the gateway (pytest). */
const CASES = JSON.parse(readFileSync(resolve(__dirname, "../../../src-tauri/tests/fixtures/speech_guard_cases.json"), "utf8")) as {
  redact: [string, string][];
  keep: string[];
};

describe("sensitive data never spoken: speech-guard", () => {
  it("checks Luhn", () => {
    expect(luhn("4111111111111111")).toBe(true);
    expect(luhn("378282246310005")).toBe(true);
    expect(luhn("046454286")).toBe(true);
    expect(luhn("4111111111111112")).toBe(false);
  });

  it("redacts every shared must-redact case exactly", () => {
    expect(CASES.redact.length).toBeGreaterThan(40);
    for (const [input, out] of CASES.redact) expect(safe(input), input).toBe(out);
  });

  it("keeps every shared must-keep case exactly", () => {
    expect(CASES.keep.length).toBeGreaterThan(40);
    same(CASES.keep);
  });

  it("is idempotent on everything it redacts", () => {
    for (const [, out] of CASES.redact) expect(safe(out), out).toBe(out);
  });

  it("is idempotent and reports kinds only", () => {
    const once = safe("PIN 4821, card 4111 1111 1111 1111, SSN 123-45-6789, password: hunter2, account 9876543");
    expect(safe(once)).toBe(once);
    expect(once).not.toMatch(/4821|4111 1111|6789|hunter2|9876543/);
    expect(redactForSpeech("PIN 4821 and 4111111111111111").kinds).toEqual(["card", "pin/code"]);
    expect(redactForSpeech("hello Nic").kinds).toEqual([]);
  });
});

describe("sensitive data never spoken: speech paths", () => {
  it("stripForSpeech and sentences redact after the markdown goes", () => {
    expect(stripForSpeech("Your **PIN** is `4821` 🔒")).toBe("Your PIN is on your screen");
    expect(sentences("Sure. Your Visa is 4111 1111 1111 1111. Anything else?").join(" ")).toBe("Sure. Your Visa is the card ending in 1111. Anything else?");
    expect(sentences("- PIN: 4821\n- Call 416-555-1234").join(" ")).toBe("PIN: on your screen. Call 416-555-1234.");
  });

  it("a streamed chunk never ends on a trigger word whose value comes next", () => {
    expect(endsOnSensitiveTrigger("Okay Nic, here's the door code:")).toBe(true);
    expect(endsOnSensitiveTrigger("Your password is")).toBe(true);
    expect(endsOnSensitiveTrigger("Your PIN for the front door is:")).toBe(true);
    expect(endsOnSensitiveTrigger("Okay Nic, I'm on it,")).toBe(false);
    const text = "Okay Nic, here's the door code: 4821. Anything else you need? ";
    const c = nextStreamChunk(text, 0);
    expect(c?.chunk).toBe("Okay Nic, here's the door code: 4821.");
    expect(stripForSpeech(c!.chunk)).toBe("Okay Nic, here's the door code: on your screen.");
    // Value not here yet: wait rather than cut.
    expect(nextStreamChunk("Okay Nic, here's the door code: 48", 0)).toBeNull();
  });

  it("an everyday 'code' / 'card' / 'account' doesn't hold Tony's first words back", () => {
    for (const t of ["Sure Nic, I'll look at the code,", "I sent the birthday card,", "Checking your account,"]) {
      expect(endsOnSensitiveTrigger(t), t).toBe(false);
      expect(nextStreamChunk(`${t} then I'll get back to you. More text here.`, 0)?.chunk, t).toBe(t);
    }
  });
});

describe("sensitive data never spoken: the Dev-mode line", () => {
  afterEach(() => onSpeechRedacted(null));

  it("stripForSpeech reports the kinds it removed, never the values", () => {
    const seen: string[][] = [];
    onSpeechRedacted((k) => seen.push([...k]));
    stripForSpeech("Your PIN is 4821 and your Visa is 4111 1111 1111 1111.");
    stripForSpeech("Nothing secret here.");
    expect(seen).toEqual([["card", "pin/code"]]);
  });
});
