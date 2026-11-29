import { describe, expect, it } from "vitest";
import { stripForSpeech } from "./tts-text";

describe("stripForSpeech emoji (honesty fix 6)", () => {
  it("drops flags, skin tones, joiners, keycaps and symbols", () => {
    expect(stripForSpeech("Booked 👍🏽 🇨🇦 👨‍👩‍👧 5️⃣ ⭐ ✅ done")).toBe("Booked 5 done");
    expect(stripForSpeech("**Chris** said *yes* 🎬")).toBe("Chris said yes");
  });
});
