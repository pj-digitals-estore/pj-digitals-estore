import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { MAX_PLAINTEXT, encryptPayload, fromB64u, generateVapidKeys, isPushEndpoint, sendWebPush, vapidAuthorization, vapidFromEnv } from "../utils/webpush.js";
import { cleanPrefs, inQuietHours, linkFor, pushMessage, shouldPush } from "../utils/pushPolicy.js";

// A pretend browser: its own key pair and auth secret, and the matching decryption (RFC 8291 section 3.4)
function browser() {
  const ecdh = crypto.createECDH("prime256v1"); ecdh.generateKeys();
  const auth = crypto.randomBytes(16);
  return { ecdh, auth, keys: { p256dh: ecdh.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
}
function decrypt(body: Buffer, b: ReturnType<typeof browser>) {
  const salt = body.subarray(0, 16), rs = body.readUInt32BE(16), idlen = body[20];
  const asPublic = body.subarray(21, 21 + idlen), data = body.subarray(21 + idlen);
  assert.equal(rs, 4096);
  const shared = b.ecdh.computeSecret(asPublic);
  const info = Buffer.concat([Buffer.from("WebPush: info\0"), b.ecdh.getPublicKey(), asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, b.auth, info, 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2); // last-record padding delimiter
  return plain.subarray(0, plain.length - 1);
}

test("the pretend browser can read what we encrypt (including Malayalam and emoji)", () => {
  const b = browser();
  for (const text of ["hello", JSON.stringify({ title: "പുതിയ ഓർഡർ 🛍️", body: "ORD-1" }), "x".repeat(MAX_PLAINTEXT)]) {
    assert.equal(decrypt(encryptPayload(Buffer.from(text), b.keys), b).toString(), text);
  }
});
test("each message uses a fresh key and salt, and tampering is detected", () => {
  const b = browser();
  const a1 = encryptPayload(Buffer.from("same"), b.keys), a2 = encryptPayload(Buffer.from("same"), b.keys);
  assert.notDeepEqual(a1, a2);
  const bad = Buffer.from(a1); bad[bad.length - 3] ^= 1;
  assert.throws(() => decrypt(bad, b));
  assert.throws(() => encryptPayload(Buffer.alloc(MAX_PLAINTEXT + 1), b.keys), /too large/);
  assert.throws(() => encryptPayload(Buffer.from("x"), { p256dh: "AAAA", auth: "AAAA" }), /bad subscription/);
});
test("RFC 8291 appendix A test vector decrypts to the published text", () => {
  // Values from the RFC (section 5 / appendix A): fixed sender key and salt, so the output is known.
  const uaPriv = fromB64u("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94");
  const uaPub = "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4";
  const auth = "BTBZMqHH6r4Tts7J_aSIgg";
  const asPriv = fromB64u("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw");
  const salt = fromB64u("DGv6ra1nlYgDCS1FRnbzlw");
  const ecdh = crypto.createECDH("prime256v1"); ecdh.setPrivateKey(asPriv);
  const out = encryptPayload(Buffer.from("When I grow up, I want to be a watermelon"), { p256dh: uaPub, auth }, { ecdh, salt });
  assert.equal(out.toString("base64url"), "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
  const ua = crypto.createECDH("prime256v1"); ua.setPrivateKey(uaPriv);
  assert.equal(decrypt(out, { ecdh: ua, auth: fromB64u(auth), keys: { p256dh: uaPub, auth } } as any).toString(), "When I grow up, I want to be a watermelon");
});
test("VAPID header: ES256 token that verifies with the public key, 12 hours, audience is the push service", () => {
  const keys = { ...generateVapidKeys(), subject: "mailto:ops@example.com" };
  const now = Date.parse("2026-12-08T00:00:00Z");
  const h = vapidAuthorization("https://fcm.googleapis.com/fcm/send/abc", keys, now);
  const m = h.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/)!;
  assert.ok(m);
  assert.equal(m[4], keys.publicKey);
  const claims = JSON.parse(fromB64u(m[2]).toString());
  assert.equal(claims.aud, "https://fcm.googleapis.com");
  assert.equal(claims.sub, "mailto:ops@example.com");
  assert.equal(claims.exp, Math.floor(now / 1000) + 43200);
  const pub = fromB64u(keys.publicKey);
  const pk = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: pub.subarray(1, 33).toString("base64url"), y: pub.subarray(33).toString("base64url") }, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key: pk, dsaEncoding: "ieee-p1363" }, fromB64u(m[3])));
});
test("push is off unless both keys are present and well formed", () => {
  const k = generateVapidKeys();
  assert.equal(vapidFromEnv({}), null);
  assert.equal(vapidFromEnv({ VAPID_PUBLIC_KEY: k.publicKey } as any), null);
  assert.equal(vapidFromEnv({ VAPID_PUBLIC_KEY: "short", VAPID_PRIVATE_KEY: k.privateKey } as any), null);
  assert.equal(vapidFromEnv({ VAPID_PUBLIC_KEY: k.publicKey, VAPID_PRIVATE_KEY: k.privateKey } as any)!.subject, "https://nbyme.com");
});
test("sendWebPush reports sent, gone, failed and off from the push service's answer", async () => {
  const b = browser(), keys = { ...generateVapidKeys(), subject: "mailto:a@b.co" };
  const sub = { endpoint: "https://fcm.googleapis.com/fcm/send/x", keys: b.keys };
  const seen: any[] = [];
  const answer = (status: number) => (async (url: any, init: any) => { seen.push({ url, init }); return { status, ok: status >= 200 && status < 300 } as any; }) as any;
  assert.equal(await sendWebPush(sub, { title: "t" }, { keys, fetchImpl: answer(201) }), "sent");
  assert.equal(seen[0].init.headers["Content-Encoding"], "aes128gcm");
  assert.equal(seen[0].init.headers.TTL, "21600");
  assert.equal(JSON.parse(decrypt(seen[0].init.body, b).toString()).title, "t");
  assert.equal(await sendWebPush(sub, {}, { keys, fetchImpl: answer(410) }), "gone");
  assert.equal(await sendWebPush(sub, {}, { keys, fetchImpl: answer(404) }), "gone");
  assert.equal(await sendWebPush(sub, {}, { keys, fetchImpl: answer(429) }), "failed");
  assert.equal(await sendWebPush(sub, {}, { keys, fetchImpl: (async () => { throw new Error("net"); }) as any }), "failed");
  assert.equal(await sendWebPush(sub, {}, { keys: null }), "off");
});
test("only real browser push services are accepted as endpoints", () => {
  for (const ok of ["https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/Q1", "https://wns2-par02p.notify.windows.com/w/?token=x"]) assert.ok(isPushEndpoint(ok), ok);
  for (const bad of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://169.254.169.254/latest", "https://evil.example.com/fcm.googleapis.com", "https://fcm.googleapis.com.evil.com/x", "https://fcm.googleapis.com:8443/x", "javascript:alert(1)", "", 5, null]) assert.ok(!isPushEndpoint(bad as any), String(bad));
});

test("settings are cleaned: unknown types and bad times are dropped", () => {
  assert.deepEqual(cleanPrefs({ muted: ["order", "order", "hack", 5], quiet: { enabled: true, from: "9pm", to: "07:30", tz: 9999 } }), { muted: ["order"], quiet: { enabled: true, from: "22:00", to: "07:30", tz: 840 } });
  assert.deepEqual(cleanPrefs(undefined), { muted: [], quiet: { enabled: false, from: "22:00", to: "07:00", tz: 330 } });
});
test("quiet hours work across midnight and in the person's time zone", () => {
  const q = { enabled: true, from: "22:00", to: "07:00", tz: 330 };
  const at = (utc: string) => new Date(`2026-12-08T${utc}:00Z`);
  assert.ok(inQuietHours(q, at("17:00"))); // 22:30 IST
  assert.ok(inQuietHours(q, at("00:00"))); // 05:30 IST
  assert.ok(!inQuietHours(q, at("02:00"))); // 07:30 IST
  assert.ok(!inQuietHours(q, at("10:00"))); // 15:30 IST
  assert.ok(!inQuietHours({ ...q, enabled: false }, at("17:00")));
  assert.ok(!inQuietHours({ ...q, from: "08:00", to: "08:00" }, at("17:00")));
  assert.ok(inQuietHours({ enabled: true, from: "13:00", to: "15:00", tz: 0 }, at("14:00")));
});
test("quiet hours silence customers but never shops, drivers or admins; muted types stay muted for everyone", () => {
  const night = new Date("2026-12-08T17:00:00Z");
  const prefs = { muted: ["system"], quiet: { enabled: true, from: "22:00", to: "07:00", tz: 330 } };
  assert.equal(shouldPush({ prefs, type: "order", role: "user", now: night }), false);
  assert.equal(shouldPush({ prefs, type: "order", role: "shop_owner", now: night }), true);
  assert.equal(shouldPush({ prefs, type: "delivery", role: "delivery_partner", now: night }), true);
  assert.equal(shouldPush({ prefs, type: "system", role: "shop_owner", now: night }), false);
  assert.equal(shouldPush({ prefs: null, type: "order", role: "user", now: night }), true);
});
test("tapping an alert opens the right place for each role", () => {
  assert.equal(linkFor("order", { orderId: "1" }, "shop_owner"), "/workspace");
  assert.equal(linkFor("delivery", {}, "delivery_partner"), "/workspace");
  assert.equal(linkFor("order", { orderId: "1" }, "user"), "/orders");
  assert.equal(linkFor("delivery", { orderIds: ["1"] }, "user"), "/orders");
  assert.equal(linkFor("support", {}, "user"), "/support");
  assert.equal(linkFor("system", {}, "user"), "/notifications");
});
test("pushMessage is short and groups repeats of the same order", () => {
  const m = pushMessage({ type: "order", title: "t".repeat(300), body: "b".repeat(500), data: { orderId: "abc" } }, "user");
  assert.equal(m.title.length, 90);
  assert.equal(m.body.length, 180);
  assert.equal(m.tag, "order-abc");
  assert.equal(m.url, "/orders");
  assert.equal(pushMessage({ type: "system", title: "x" }).tag, "system");
});
