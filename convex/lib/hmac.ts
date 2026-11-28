/**
 * HMAC-SHA256 signing used on every hop between Convex and n8n.
 *
 *   X-LendLoop-Timestamp: <unix seconds>
 *   X-LendLoop-Signature: sha256=<hex(HMAC(secret, `${timestamp}.${rawBody}`))>
 *
 * Signing the timestamp together with the exact raw body means:
 *  - the body cannot be altered without the secret,
 *  - a captured request cannot be replayed outside the tolerance window.
 *
 * Uses Web Crypto, which is available in the default Convex runtime (no Node
 * action needed) and in n8n Code nodes via Node's `crypto` module.
 */

export const SIGNATURE_HEADER = "X-LendLoop-Signature";
export const TIMESTAMP_HEADER = "X-LendLoop-Timestamp";
export const DEFAULT_TOLERANCE_SECONDS = 5 * 60;

const encoder = new TextEncoder();

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Constant-time string comparison (avoids leaking how many chars matched). */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function sign(
  secret: string,
  rawBody: string,
  timestamp: number = Math.floor(Date.now() / 1000),
): Promise<{ timestamp: string; signature: string }> {
  const ts = String(timestamp);
  return {
    timestamp: ts,
    signature: `sha256=${await hmacHex(secret, `${ts}.${rawBody}`)}`,
  };
}

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing" | "stale" | "mismatch" };

export async function verify(opts: {
  secret: string;
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): Promise<VerifyResult> {
  const { secret, rawBody, timestamp, signature } = opts;
  if (!timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) {
    return { ok: false, reason: "missing" };
  }
  const now = opts.nowSeconds ?? Math.floor(Date.now() / 1000);
  const tolerance = opts.toleranceSeconds ?? DEFAULT_TOLERANCE_SECONDS;
  if (Math.abs(now - Number(timestamp)) > tolerance) {
    return { ok: false, reason: "stale" };
  }
  const expected = `sha256=${await hmacHex(secret, `${timestamp}.${rawBody}`)}`;
  return timingSafeEqual(expected, signature)
    ? { ok: true }
    : { ok: false, reason: "mismatch" };
}
