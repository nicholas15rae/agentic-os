import { describe, expect, it } from "vitest";
import { BRIEF_ASSISTANT_OPTIONS } from "./DirectorSettings";

// Settings → Integrations → AI & models → Director: the hint under "Brief assistant".
describe("Director brief assistant hint", () => {
  it("says Local stays on this PC (Nic 12-02: never the droplet or cloud) and Gemini goes to Google", () => {
    const hint = (id: string) => BRIEF_ASSISTANT_OPTIONS.find((o) => o.id === id)?.hint ?? "";
    expect(hint("local")).toMatch(/Stays on this PC/);
    expect(hint("local")).toMatch(/never the droplet or a cloud model/);
    expect(hint("local")).not.toMatch(/model chain/);
    expect(hint("gemini")).toMatch(/go to Google/);
  });
});
