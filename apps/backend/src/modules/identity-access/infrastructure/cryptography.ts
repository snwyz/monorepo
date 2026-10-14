import { createCipheriv, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import type { IdentityCryptography } from "../domain/ports";

export function constantTimeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function createIdentityCryptography(hmacKey: string, encryptionKey: string): IdentityCryptography {
  if (![hmacKey, encryptionKey].every(value => /^[a-f0-9]{64}$/i.test(value))) throw new Error("身份服务密钥格式不正确");
  return {
    randomToken: () => randomBytes(32).toString("base64url"),
    randomCode: () => randomInt(0, 1_000_000).toString().padStart(6, "0"),
    randomId: randomUUID,
    digest: (purpose, value) => createHmac("sha256", Buffer.from(hmacKey, "hex")).update(`${purpose}\0${value}`).digest("hex"),
    encrypt(value) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", Buffer.from(encryptionKey, "hex"), iv);
      cipher.setAAD(Buffer.from("identity-email-v1"));
      const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
      return ["v1", iv.toString("base64url"), encrypted.toString("base64url"), cipher.getAuthTag().toString("base64url")].join(".");
    },
  };
}
