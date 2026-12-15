import { createHmac, randomUUID } from "node:crypto";
import type { EmailGateway } from "../domain/ports";

const encode = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
export function signMailRequest(parameters: Record<string, string>, secret: string): string {
  const canonical = Object.keys(parameters).sort().map(key => `${encode(key)}=${encode(parameters[key])}`).join("&");
  return createHmac("sha1", `${secret}&`).update(`POST&%2F&${encode(canonical)}`).digest("base64");
}
interface MailConfiguration { accessKeyId: string; accessKeySecret: string; accountName: string; enabled: boolean }
export function createAliyunEmailGateway(config: MailConfiguration, request = fetch): EmailGateway {
  return {
    async sendCode(email, code, purpose = "login") {
      if (!config.enabled) return "failed";
      const action = { login: "登录", register: "注册", reset: "重置密码" }[purpose];
      const parameters: Record<string, string> = {
        AccessKeyId: config.accessKeyId, Action: "SingleSendMail", Version: "2015-11-23", Format: "JSON",
        RegionId: "cn-hangzhou", SignatureMethod: "HMAC-SHA1", SignatureVersion: "1.0", SignatureNonce: randomUUID(), Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
        AccountName: config.accountName, AddressType: "1", ReplyToAddress: "false", FromAlias: "Roadbook",
        ToAddress: email, Subject: `Roadbook ${action}验证码`, TextBody: `你的${action}验证码是：${code}\n\n5 分钟内有效，请勿将验证码转发给他人。如果不是你本人操作，请忽略此邮件。`,
      };
      parameters.Signature = signMailRequest(parameters, config.accessKeySecret);
      try {
        const response = await request("https://dm.aliyuncs.com/", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(parameters), signal: AbortSignal.timeout(8000), redirect: "error", cache: "no-store" });
        const result: unknown = await response.json();
        if (response.ok && result && typeof result === "object" && "EnvId" in result && typeof result.EnvId === "string") return "sent";
        // 只有供应商明确拒绝才算失败；服务器错误、不可解析响应均按未知处理。
        if (response.status >= 400 && response.status < 500) return "failed";
        return "unknown";
      } catch { return "unknown"; }
    },
  };
}
