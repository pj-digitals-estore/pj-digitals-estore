import crypto from "node:crypto";

/**
 * Web Push without a dependency: VAPID (RFC 8292) + message encryption "aes128gcm" (RFC 8291 / RFC 8188).
 * Browsers (Chrome, Brave, Edge, Firefox, Safari 16.4+ for installed web apps) accept exactly this.
 * Everything here is pure except sendWebPush(), which does one HTTPS POST to the browser's push service.
 */

const b64u = (b: Buffer) => b.toString("base64url");
export const fromB64u = (s: string) => Buffer.from(s, "base64url");

export type PushKeys = { publicKey: string; privateKey: string; subject: string };
export type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } };

/** Reads the three VAPID settings; null when push is not configured (everything then quietly does nothing). */
export function vapidFromEnv(env: NodeJS.ProcessEnv = process.env): PushKeys | null {
  const publicKey = (env.VAPID_PUBLIC_KEY || "").trim();
  const privateKey = (env.VAPID_PRIVATE_KEY || "").trim();
  if (!publicKey || !privateKey) return null;
  if (fromB64u(publicKey).length !== 65 || fromB64u(privateKey).length !== 32) return null;
  return { publicKey, privateKey, subject: (env.VAPID_SUBJECT || "https://nbyme.com").trim() };
}

/** A new key pair in the form browsers and this module use: both base64url, public = 65-byte uncompressed point. */
export function generateVapidKeys() {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return { publicKey: b64u(ecdh.getPublicKey()), privateKey: b64u(ecdh.getPrivateKey()) };
}

function signingKey(keys: PushKeys) {
  const pub = fromB64u(keys.publicKey);
  return crypto.createPrivateKey({
    key: { kty: "EC", crv: "P-256", x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)), d: keys.privateKey },
    format: "jwk",
  });
}

/** The Authorization header value that proves the message comes from this server. Valid 12 hours. */
export function vapidAuthorization(endpoint: string, keys: PushKeys, nowMs = Date.now()) {
  const aud = new URL(endpoint).origin;
  const enc = (o: object) => b64u(Buffer.from(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: keys.subject })}`;
  const sig = crypto.sign("sha256", Buffer.from(unsigned), { key: signingKey(keys), dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${keys.publicKey}`;
}

export const MAX_PLAINTEXT = 3500; // the push service limit is 4096 bytes per message; stay well under it

/** Encrypts `plaintext` for one subscription. `fixed` is for tests only (a fixed sender key and salt). */
export function encryptPayload(plaintext: Buffer, sub: Subscription["keys"], fixed?: { ecdh?: crypto.ECDH; salt?: Buffer }) {
  if (plaintext.length > MAX_PLAINTEXT) throw new Error("push payload too large");
  const uaPublic = fromB64u(sub.p256dh);
  const authSecret = fromB64u(sub.auth);
  if (uaPublic.length !== 65 || authSecret.length < 16) throw new Error("bad subscription keys");

  const ecdh = fixed?.ecdh || crypto.createECDH("prime256v1");
  if (!fixed?.ecdh) ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const salt = fixed?.salt || crypto.randomBytes(16);

  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));

  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

export type SendResult = "sent" | "gone" | "failed" | "off";

/** Sends one message. "gone" means the browser says this subscription no longer exists: delete it. Never throws. */
export async function sendWebPush(sub: Subscription, payload: object, opts: { ttl?: number; urgency?: "very-low" | "low" | "normal" | "high"; keys?: PushKeys | null; fetchImpl?: typeof fetch; timeoutMs?: number } = {}): Promise<SendResult> {
  const keys = opts.keys === undefined ? vapidFromEnv() : opts.keys;
  if (!keys) return "off";
  try {
    const body = encryptPayload(Buffer.from(JSON.stringify(payload)), sub.keys);
    const res = await (opts.fetchImpl || fetch)(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: vapidAuthorization(sub.endpoint, keys),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(opts.ttl ?? 6 * 3600),
        Urgency: opts.urgency || "normal",
      },
      body,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 8000),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}

/** Only real browser push services are accepted as endpoints (stops the server being pointed at internal addresses). */
export function isPushEndpoint(endpoint: unknown): endpoint is string {
  if (typeof endpoint !== "string" || endpoint.length > 1000) return false;
  let u: URL;
  try { u = new URL(endpoint); } catch { return false; }
  if (u.protocol !== "https:" || u.port) return false;
  const h = u.hostname.toLowerCase();
  return (
    h === "fcm.googleapis.com" ||
    h.endsWith(".push.services.mozilla.com") || h === "push.services.mozilla.com" ||
    h.endsWith(".push.apple.com") || h === "web.push.apple.com" ||
    h.endsWith(".notify.windows.com") ||
    h === "updates.push.services.mozilla.com"
  );
}
