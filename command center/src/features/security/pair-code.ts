/**
 * The typed pairing code (fallback for the pairing QR): 8 characters from an alphabet without
 * look-alikes (no 0/O, 1/I), shown as ABCD-2345. Mirrors security_api.py (PAIR_CODE_*).
 */
export const PAIR_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const PAIR_CODE_LEN = 8;

/** A fresh random code (crypto random, no modulo bias: the alphabet is 32 long). */
export function makePairCode(rand: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))): string {
  return [...rand(PAIR_CODE_LEN)].map((b) => PAIR_CODE_ALPHABET[b % 32]).join("");
}

/** "abcd-2345 " → "ABCD2345". */
export const normPairCode = (s: string) => s.toUpperCase().replace(/[\s-]/g, "");

export const isShortPairCode = (s: string) => {
  const c = normPairCode(s);
  return c.length === PAIR_CODE_LEN && [...c].every((ch) => PAIR_CODE_ALPHABET.includes(ch));
};

export const formatPairCode = (c: string) => `${c.slice(0, 4)}-${c.slice(4)}`;
