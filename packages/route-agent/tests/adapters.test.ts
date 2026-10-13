import { describe, expect, it, vi } from "vitest";
import {
  createAnthropicModelAdapter,
  createBigModelAdapter,
  createOpenAICompatibleModelAdapter,
} from "../src/server";

const request = () => ({
  system: "系统指令",
  user: "测试数据",
  maxOutputTokens: 500,
  signal: new AbortController().signal,
});
const chatReply = () =>
  Response.json({
    model: "served-model",
    choices: [
      {
        finish_reason: "stop",
        message: { content: '{"ok":true}', reasoning_content: "不公开的推理" },
      },
    ],
    usage: {
      prompt_tokens: 10,
      completion_tokens: 6,
      completion_tokens_details: { reasoning_tokens: 3 },
    },
  });

describe("模型协议适配器", () => {
  it("兼容模型可更换服务端点，受控字段不被扩展参数覆盖", async () => {
    const transport = vi.fn().mockResolvedValue(chatReply());
    const model = createOpenAICompatibleModelAdapter({
      provider: "example",
      model: "model-b",
      apiKey: "test-only-key",
      baseUrl: "https://model.example/v1",
      extraBody: { model: "wrong", max_tokens: 999999, stream: true },
      fetch: transport,
    });
    const result = await model.generate(request());
    const [url, options] = transport.mock.calls[0];
    expect(url).toBe("https://model.example/v1/chat/completions");
    expect(JSON.parse(options.body)).toMatchObject({
      model: "model-b",
      max_tokens: 500,
      stream: false,
    });
    expect(options.headers.authorization).toBe("Bearer test-only-key");
    expect(result.model).toBe("served-model");
    expect(result.usage?.outputTokens).toBe(6);
    expect(JSON.stringify(result)).not.toContain("不公开的推理");
  });
  it("GLM 型号切换时参数由适配器决定，旧模型不强塞思考强度", async () => {
    const transport = vi.fn().mockImplementation(async () => chatReply());
    for (const model of ["glm-5.3-flash", "glm-4.7-flash"])
      await createBigModelAdapter({
        apiKey: "test-only-key",
        model,
        fetch: transport,
      }).generate(request());
    expect(JSON.parse(transport.mock.calls[0][1].body).reasoning_effort).toBe(
      "high",
    );
    expect(
      JSON.parse(transport.mock.calls[1][1].body).reasoning_effort,
    ).toBeUndefined();
  });
  it("供应商拥堵只返回错误码，不泄漏供应商正文或自动重试", async () => {
    const transport = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: { code: "1305", message: "正文含有密钥与原文" } },
          { status: 429 },
        ),
      );
    const model = createBigModelAdapter({
      apiKey: "test-only-key",
      model: "glm-5.3-flash",
      fetch: transport,
    });
    try {
      await model.generate(request());
      throw new Error("应当失败");
    } catch (error) {
      expect(error).toMatchObject({
        code: "provider_failure",
        details: { httpStatus: 429, providerCode: "1305", retryable: true },
      });
      expect(JSON.stringify(error)).not.toContain("正文含有");
    }
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it("截断输出不能作为成功，已返回的用量保留", async () => {
    const transport = vi.fn().mockResolvedValue(
      Response.json({
        choices: [{ finish_reason: "length", message: { content: "{}" } }],
        usage: { prompt_tokens: 2, completion_tokens: 500 },
      }),
    );
    await expect(
      createBigModelAdapter({
        apiKey: "test-only-key",
        model: "glm-5.3-flash",
        fetch: transport,
      }).generate(request()),
    ).rejects.toMatchObject({
      code: "model_output_incomplete",
      details: { usage: { outputTokens: 500 } },
    });
  });
  it("Anthropic 协议归一化正文和缓存用量，不返回 thinking 块", async () => {
    const transport = vi.fn().mockResolvedValue(
      Response.json({
        model: "another-model",
        stop_reason: "end_turn",
        content: [
          { type: "thinking", thinking: "内部推理" },
          { type: "text", text: '{"ok":true}' },
        ],
        usage: {
          input_tokens: 10,
          cache_creation_input_tokens: 5,
          cache_read_input_tokens: 3,
          output_tokens: 4,
        },
      }),
    );
    const result = await createAnthropicModelAdapter({
      apiKey: "test-only-key",
      model: "another-model",
      fetch: transport,
    }).generate(request());
    expect(transport.mock.calls[0][0]).toBe(
      "https://api.anthropic.com/v1/messages",
    );
    expect(JSON.parse(transport.mock.calls[0][1].body).system).toBe("系统指令");
    expect(result.content).toBe('{"ok":true}');
    expect(result.usage?.inputTokens).toBe(18);
    expect(result.usage?.cachedInputTokens).toBe(3);
  });
});
