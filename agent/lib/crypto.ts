/**
 * E1 — Instagram tokens are encrypted app-side with AES-256-GCM before they touch Supabase.
 * Ciphertext format: base64( iv[12] | tag[16] | data ). Key: IG_TOKEN_KEY, 32 bytes base64.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

function keyBytes(keyB64: string): Buffer {
  const key = Buffer.from(keyB64, "base64");
  if (key.length !== 32) throw new Error("IG_TOKEN_KEY must be 32 bytes base64 (openssl rand -base64 32)");
  return key;
}

export function encrypt(plain: string, keyB64: string): string {
  const key = keyBytes(keyB64);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, data]).toString("base64");
}

export function decrypt(cipherB64: string, keyB64: string): string {
  const key = keyBytes(keyB64);
  const buf = Buffer.from(cipherB64, "base64");
  if (buf.length < 28) throw new Error("ciphertext too short");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}
