import { describe, expect, it } from "vitest";
import { resolveSaver, saverMotion, type SaverInputs } from "./saver";

const base: SaverInputs = { mode: "auto", batteryPct: 20, onMobileData: true, battery: { level: 0.8, charging: false }, net: { type: "wifi" } };

describe("battery and data saver", () => {
  it("auto: off on wifi with a good battery", () => {
    expect(resolveSaver(base)).toEqual({ active: false, reasons: [] });
  });

  it("auto: on at a low battery unless charging", () => {
    expect(resolveSaver({ ...base, battery: { level: 0.15, charging: false } }).reasons).toEqual(["battery"]);
    expect(resolveSaver({ ...base, battery: { level: 0.15, charging: true } }).active).toBe(false);
    expect(resolveSaver({ ...base, batteryPct: 10, battery: { level: 0.15, charging: false } }).active).toBe(false);
  });

  it("auto: on over mobile data (if wanted), Android data saver, or a 2G network", () => {
    expect(resolveSaver({ ...base, net: { type: "cellular" } }).reasons).toEqual(["mobile-data"]);
    expect(resolveSaver({ ...base, onMobileData: false, net: { type: "cellular" } }).active).toBe(false);
    expect(resolveSaver({ ...base, net: { type: "wifi", saveData: true } }).reasons).toEqual(["data-saver"]);
    expect(resolveSaver({ ...base, net: { effectiveType: "2g" } }).reasons).toEqual(["slow-network"]);
  });

  it("works without the battery / network APIs (desktop)", () => {
    expect(resolveSaver({ mode: "auto", batteryPct: 20, onMobileData: true }).active).toBe(false);
  });

  it("manual on / off win", () => {
    expect(resolveSaver({ ...base, mode: "on" })).toEqual({ active: true, reasons: ["manual"] });
    expect(resolveSaver({ ...base, mode: "off", battery: { level: 0.01, charging: false } }).active).toBe(false);
  });

  it("caps motion at calm while on, never raises it", () => {
    expect(saverMotion("full", true)).toBe("reduced");
    expect(saverMotion(undefined, true)).toBe("reduced");
    expect(saverMotion("off", true)).toBe("off");
    expect(saverMotion("full", false)).toBe("full");
  });
});
