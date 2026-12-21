import { hashPassword, verifyPassword } from "./password-hasher";
import { createCipheriv, createDecipheriv, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { maskEmail, normalizeEmail } from "../domain/model";
import type { IdentityCryptography } from "../domain/ports";

export function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
const emailAad = Buffer.from("identity-email-v1");
export type ReadMaskedEmail = (ciphertext: string, lookup: string) => string | undefined;

export function createIdentityCryptography(hmacKey: string, encryptionKey: string): IdentityCryptography & { readMaskedEmail: ReadMaskedEmail } {
  if (![hmacKey, encryptionKey].every(value => /^[a-f0-9]{64}$/i.test(value))) throw new Error("身份服务密钥格式不正确");
  const digest = (purpose: string, value: string) =>
    createHmac("sha256", Buffer.from(hmacKey, "hex")).update(`${purpose}\0${value}`).digest("hex");
  const key = Buffer.from(encryptionKey, "hex");
  const readEmail = createVerifiedEmailReader(encryptionKey, digest);
  return {
    hashPassword, verifyPassword,
    randomToken: () => randomBytes(32).toString("base64url"),
    randomCode: () => randomInt(0, 1_000_000).toString().padStart(6, "0"),
    randomId: randomUUID,
    digest,
    // 只对外提供脱敏投影。历史密文不可用时不影响已有会话，也不输出原始异常。
    readMaskedEmail(ciphertext, lookup) {
      const email = readEmail(ciphertext, lookup, "email");
      return email && maskEmail(email);
    },
    encrypt(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      cipher.setAAD(emailAad);
      const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return ["v1", iv.toString("base64url"), encrypted.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
    },
  };
}

// 明文仅供受控查询使用。身份服务对外仍只提供脱敏结果。
export function createVerifiedEmailReader(encryptionKey: string, digest: IdentityCryptography["digest"]) {
  const key = Buffer.from(encryptionKey, "hex");
  return (ciphertext: string, lookup: string, purpose: "email" | "google-email") => {
    const parts = ciphertext.split(".");
    if (parts.length !== 4 || parts[0] !== "v1") return;
    try {
      const [, iv, data, tag] = parts;
      const nonce = Buffer.from(iv, "base64url");
      if (nonce.length !== 12) return;
      const decipher = createDecipheriv("aes-256-gcm", key, nonce, { authTagLength: 16 });
      decipher.setAAD(emailAad);
      decipher.setAuthTag(Buffer.from(tag, "base64url"));
      const email = normalizeEmail(Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8"));
      if (!constantTimeEqual(digest(purpose, email), lookup)) return;
      return email;
    } catch {
      return;
    }
  };
}
