import { describe, expect, it } from "vitest";
import { endsOnSensitiveTrigger, luhn, redactForSpeech, speechSafe as safe } from "./speech-guard";
import { nextStreamChunk, sentences, stripForSpeech } from "./tts-text";

const same = (list: string[]) => {
  for (const t of list) expect(safe(t), t).toBe(t);
};

describe("sensitive data never spoken: speech-guard", () => {
  it("checks Luhn", () => {
    expect(luhn("4111111111111111")).toBe(true);
    expect(luhn("378282246310005")).toBe(true);
    expect(luhn("046454286")).toBe(true);
    expect(luhn("4111111111111112")).toBe(false);
  });

  it("card numbers become the last four", () => {
    expect(safe("Your Visa is 4111 1111 1111 1111.")).toBe("Your Visa is the card ending in 1111.");
    expect(safe("Card: 4111-1111-1111-1111, exp 12/27")).toBe("Card: the card ending in 1111, exp 12/27");
    expect(safe("number 4111111111111111 on file")).toBe("number the card ending in 1111 on file");
    expect(safe("Amex 3782 822463 10005 works")).toBe("Amex the card ending in 0005 works");
    expect(safe("**5555 5555 5555 4444**")).toBe("**the card ending in 4444**");
    expect(safe("4111 1111 1111 1111 12 27")).toBe("the card ending in 1111 12 27");
  });

  it("leaves non-Luhn runs and invoice / order / tracking numbers alone", () => {
    same(["ref 4111 1111 1111 1112 ok", "Invoice 4111111111111111 is paid", "order number 4111 1111 1111 1111 shipped", "tracking no. 4111111111111111"]);
    expect(safe("order paid with card 4111111111111111")).toBe("order paid with card the card ending in 1111");
  });

  it("PINs and codes", () => {
    expect(safe("Your PIN is 4821.")).toBe("Your PIN is on your screen.");
    expect(safe("PIN: 4821")).toBe("PIN: on your screen");
    expect(safe("the pin's 0000 for now")).toBe("the pin's on your screen for now");
    expect(safe("The door code is 1234#")).toBe("The door code is on your screen#");
    expect(safe("alarm code for the studio is 7788")).toBe("alarm code for the studio is on your screen");
    expect(safe("Your verification code is 123 456.")).toBe("Your verification code is on your screen.");
    expect(safe("CVV 123")).toBe("CVV on your screen");
    expect(safe('security code: "A7X9"')).toBe("security code: on your screen");
    expect(safe("gate code is AB12CD, thanks")).toBe("gate code is on your screen, thanks");
  });

  it("codes that are not secrets stay", () => {
    same([
      "Your postal code is M5V 2T6.",
      "zip code 90210",
      "Use promo code SAVE20 at checkout.",
      "error code 404",
      "Booking code AC1234 is confirmed",
      "The code is ready for review.",
      "I'll pin it to the top.",
      "pin 3 notes",
      "the code at line 42 is wrong",
      "a 6-digit code was sent",
      "Your PIN is on your screen.",
    ]);
  });

  it("passwords", () => {
    expect(safe("The Wi-Fi password is hunter22.")).toBe("The Wi-Fi password is on your screen.");
    expect(safe("password: swordfish")).toBe("password: on your screen");
    expect(safe("Your Netflix password is Tr0ub4dor&3")).toBe("Your Netflix password is on your screen");
    expect(safe("password for Netflix is 'correct horse'")).toBe("password for Netflix is on your screen");
    expect(safe("the password is swordfish")).toBe("the password is on your screen");
    expect(safe("password Xy9!pass")).toBe("password on your screen");
    same([
      "Your password expires soon.",
      "The password is wrong.",
      "your password is expired",
      "Use the password manager.",
      "password reset sent",
      "a password expires soon",
      "Your password is on your screen.",
    ]);
  });

  it("ID numbers", () => {
    expect(safe("Your passport number is AB1234567.")).toBe("Your passport number is on your screen.");
    expect(safe("licence: A1234-56789-01234")).toBe("licence: on your screen");
    expect(safe("Health card 1234 567 890 AB, version ok")).toBe("Health card on your screen, version ok");
    expect(safe("My SIN is 046 454 286")).toBe("My SIN is on your screen");
    expect(safe("SSN: 123-45-6789")).toBe("SSN: on your screen");
    expect(safe("It's 123-45-6789.")).toBe("It's the number on your screen.");
    expect(safe("use 046 454 286 there")).toBe("use the number on your screen there");
    expect(safe("the licence A1234 56789 01234")).toBe("the licence on your screen");
    expect(safe("number A1234-56789-01234 ok")).toBe("number the number on your screen ok");
    same(["Your passport expires in 2027.", "licence class G2", "a sin to waste it", "Booking ID 55821 is set", "123 456 789 is not valid Luhn"]);
  });

  it("account numbers", () => {
    expect(safe("Your chequing account number is 1234567.")).toBe("Your chequing account number is the one ending in 4567.");
    expect(safe("acct #00123-456789")).toBe("acct #the one ending in 6789");
    expect(safe("IBAN GB82 WEST 1234 5698 7654 32")).toBe("IBAN the one ending in 5432");
    same(["account 3 of 5 is done", "Your savings are $12,345.67.", "account balance is 12345"]);
  });

  it("everyday numbers are spoken as is (phone numbers are never redacted)", () => {
    same([
      "Call me at 416-555-1234 or (647) 555-9876.",
      "My number is +1 416 555 1234.",
      "Toll free 1-800-555-0199.",
      "Two numbers: 416 555 1234 416 555 9876",
      "The shoot is at 10:30 AM on 2026-11-30.",
      "Friday, November 27 at 3 pm",
      "It costs $1,299.99, or 1299 dollars.",
      "Invoice INV-2026-00042 for $850 is due 12/15/2026.",
      "Invoice 2026000123 was sent.",
      "Flight AC 123 leaves from gate C32.",
      "Order #1234567890123 shipped.",
      "We have 1234 5678 views.",
    ]);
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
    expect(endsOnSensitiveTrigger("Okay Nic, I'm on it,")).toBe(false);
    const text = "Okay Nic, here's the door code: 4821. Anything else you need? ";
    const c = nextStreamChunk(text, 0);
    expect(c?.chunk).toBe("Okay Nic, here's the door code: 4821.");
    expect(stripForSpeech(c!.chunk)).toBe("Okay Nic, here's the door code: on your screen.");
    // Value not here yet: wait rather than cut.
    expect(nextStreamChunk("Okay Nic, here's the door code: 48", 0)).toBeNull();
  });
});
