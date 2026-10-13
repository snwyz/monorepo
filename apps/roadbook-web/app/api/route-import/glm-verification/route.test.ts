import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET, POST } from "./route";

function request(stage = "extract") {
  return new NextRequest(
    "http://127.0.0.1:3001/api/route-import/glm-verification",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        stage,
        note: {
          id: "test-note",
          title: "测试路线",
          text: "D1｜甲地→乙地",
          images: [],
        },
      }),
    },
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("本地 GLM 验证代理", () => {
  it("来源输入错误仍返回 400，不被 Agent 错误分层改变", async () => {
    vi.stubEnv("NODE_ENV", "development");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const response = await POST(
      new NextRequest(
        "http://127.0.0.1:3001/api/route-import/glm-verification",
        {
          method: "POST",
          body: JSON.stringify({
            stage: "extract",
            note: { id: "bad", title: "", text: "", images: [] },
          }),
        },
      ),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_input" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("模型的非法候选仍返回原有错误码，不泄漏领域内部错误", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ZHIPU_API_KEY", "test-only-key");
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify({
                visits: ["甲地", "虚构地点"].map((name, index) => ({
                  sequence: index + 1,
                  name,
                  source_day: 1,
                  arrival_mode: "driving",
                  evidence: "D1｜甲地→乙地",
                })),
                road_requirements: [],
                uncertainties: [],
              }),
            },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 2 },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const response = await POST(request());
    expect(response.status).toBe(502);
    expect(await response.json()).toEqual({ error: "invalid_model_output" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("生产环境关闭且不会调用模型", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect((await POST(request())).status).toBe(404);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("只公开是否已配置，不返回密钥", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ZHIPU_API_KEY", "test-only-key");
    const response = await GET(
      new NextRequest(
        "http://127.0.0.1:3001/api/route-import/glm-verification",
      ),
    );
    expect(await response.json()).toEqual({
      model: "glm-5.3-flash",
      configured: true,
    });
  });
  it("固定模型并按官方 Bearer 格式认证，不返回推理过程", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ZHIPU_API_KEY", "test-only-key");
    const output = {
      visits: ["甲地", "乙地"].map((name, i) => ({
        sequence: i + 1,
        name,
        source_day: 1,
        arrival_mode: "driving",
        evidence: "D1｜甲地→乙地",
      })),
      road_requirements: [],
      uncertainties: [],
    };
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content: JSON.stringify(output),
              reasoning_content: "内部推理",
            },
          },
        ],
        usage: { prompt_tokens: 6, completion_tokens: 4 },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const response = await POST(request());
    expect(response.status).toBe(200);
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe("https://open.bigmodel.cn/api/paas/v4/chat/completions");
    expect(options.headers.authorization).toBe("Bearer test-only-key");
    expect(JSON.parse(options.body).model).toBe("glm-5.3-flash");
    expect(JSON.parse(options.body).max_tokens).toBe(10000);
    expect(JSON.parse(options.body).reasoning_effort).toBe("high");
    expect(await response.text()).not.toContain("内部推理");
  });
  it("鉴权失败不返回供应商错误正文且不自动重试", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ZHIPU_API_KEY", "test-only-key");
    const fetch = vi
      .fn()
      .mockResolvedValue(
        Response.json(
          { error: { code: "401", message: "不应公开的供应商原始错误" } },
          { status: 401 },
        ),
      );
    vi.stubGlobal("fetch", fetch);
    const response = await POST(request());
    expect(await response.json()).toEqual({
      error: "model_request_failed",
      http_status: 401,
      provider_code: "401",
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it("客户端不能通过旧的任意提示词字段发起模型调用", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ZHIPU_API_KEY", "test-only-key");
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const response = await POST(
      new NextRequest(
        "http://127.0.0.1:3001/api/route-import/glm-verification",
        {
          method: "POST",
          body: JSON.stringify({
            stage: "extract",
            content: "客户端任意提示词",
          }),
        },
      ),
    );
    expect(response.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("服务端配置切换供应商及型号，不修改核心流程", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("ROUTE_IMPORT_MODEL_PROVIDER", "openai_compatible");
    vi.stubEnv("ROUTE_IMPORT_MODEL", "model-b");
    vi.stubEnv("ROUTE_IMPORT_MODEL_API_KEY", "test-key-b");
    vi.stubEnv("ROUTE_IMPORT_MODEL_BASE_URL", "https://model.example/v1");
    const output = {
      visits: ["甲地", "乙地"].map((name, i) => ({
        sequence: i + 1,
        name,
        source_day: 1,
        arrival_mode: "driving",
        evidence: "D1｜甲地→乙地",
      })),
      road_requirements: [],
      uncertainties: [],
    };
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { content: JSON.stringify(output) },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 2 },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    expect((await POST(request())).status).toBe(200);
    expect(fetch.mock.calls[0][0]).toBe(
      "https://model.example/v1/chat/completions",
    );
    expect(JSON.parse(fetch.mock.calls[0][1].body).model).toBe("model-b");
    expect(fetch.mock.calls[0][1].headers.authorization).toBe(
      "Bearer test-key-b",
    );
  });
});
