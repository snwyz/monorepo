import { describe, expect, it, vi } from "vitest";
import { createAliyunEmailGateway, signMailRequest } from "./aliyun-email-gateway";
describe("阿里云发信适配器", () => {
  it("通过阿里云官方签名测试向量（包含特殊字符）", () => {
    const parameters = Object.fromEntries(new URLSearchParams("AccessKeyId=testid&Action=SingleSendMail&AddressType=1&Format=XML&HtmlBody=4&RegionId=cn-hangzhou&ReplyToAddress=true&SignatureMethod=HMAC-SHA1&SignatureNonce=c1b2c332-4cfb-4a0f-b8cc-ebe622aa0a5c&SignatureVersion=1.0&Subject=3&TagName=2&Timestamp=2016-10-20T06:27:56Z&ToAddress=1%40test.com&Version=2015-11-23"));
    parameters.AccountName = "<a%b'>";
    expect(signMailRequest(parameters, "testsecret")).toBe("llJfXJjBW3OacrVgxxsITgYaYm0=");
  });
  it("固定发信主体、单收件人、HTTPS POST；不把密钥放入 URL", async () => {
    const request = vi.fn().mockResolvedValue(Response.json({ EnvId: "test-receipt" }));
    const gateway = createAliyunEmailGateway({ accessKeyId: "test-id", accessKeySecret: "test-secret", accountName: "no-reply@mail.qqmap.app", enabled: true }, request);
    expect(await gateway.sendCode("recipient@example.com", "012345")).toBe("sent");
    expect(request.mock.calls[0][0]).toBe("https://dm.aliyuncs.com/");
    const options = request.mock.calls[0][1];
    expect(options.method).toBe("POST");
    expect(options.body.get("ToAddress")).toBe("recipient@example.com");
    expect(options.body.get("AccountName")).toBe("no-reply@mail.qqmap.app");
    expect(options.body.toString()).not.toContain("test-secret");
  });
  it("未启用不访问供应商，超时不重复发信", async () => {
    const request = vi.fn().mockRejectedValue(new Error("timeout"));
    const config = { accessKeyId: "test-id", accessKeySecret: "test-secret", accountName: "n@example.com", enabled: false };
    expect(await createAliyunEmailGateway(config, request).sendCode("r@example.com", "123456")).toBe("failed");
    expect(request).not.toHaveBeenCalled();
    expect(await createAliyunEmailGateway({ ...config, enabled: true }, request).sendCode("r@example.com", "123456")).toBe("unknown");
    expect(request).toHaveBeenCalledTimes(1);
  });
});
