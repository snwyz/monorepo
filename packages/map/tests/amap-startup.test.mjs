import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";

// 在隔离环境执行真实适配器源码，模拟网络与 SDK 完成顺序，不访问真实地图服务。
function setup() {
  const requests = [];
  const scripts = [];
  const window = { location: { hostname: "test.invalid", origin: "https://test.invalid" } };
  const context = vm.createContext({
    window,
    navigator: { permissions: { query: async () => ({ state: "prompt" }) } },
    console,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    fetch(url) {
      return new Promise((resolve, reject) => requests.push({ url, resolve, reject }));
    },
    document: {
      getElementById: () => null,
      createElement() {
        const listeners = {};
        return { listeners, addEventListener: (name, callback) => { listeners[name] = callback; } };
      },
      head: { appendChild: (script) => scripts.push(script) },
    },
  });
  const modules = new Map();
  function load(path) {
    if (modules.has(path)) return modules.get(path).exports;
    const module = { exports: {} };
    modules.set(path, module);
    const source = ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: { target: ts.ScriptTarget.ES2019, module: ts.ModuleKind.CommonJS },
    }).outputText;
    const execute = vm.runInContext(`(function(require, module, exports) {${source}\n})`, context);
    execute((specifier) => load(resolve(dirname(path), `${specifier}.ts`)), module, module.exports);
    return module.exports;
  }
  const { AmapWebAdapter, amapSdkUrl } = load(fileURLToPath(new URL("../src/amap-web.ts", import.meta.url)));
  return {
    AmapWebAdapter, amapSdkUrl,
    requests,
    scripts,
    sdkReady() {
      window.AMap = {};
      scripts[scripts.length - 1].listeners.load();
    },
    ipReady(index = 0, rectangle = "110,30;112,32") {
      requests[index].resolve({ ok: true, json: async () => ({ status: "1", rectangle }) });
    },
  };
}

test("并发创建只请求一次 SDK，预加载与执行 URL 一致，未授权时无 IP 请求", async () => {
  const fixture = setup();
  const key = " test/key ";
  const first = fixture.AmapWebAdapter.create({ key });
  const second = fixture.AmapWebAdapter.create({ key });
  assert.equal(fixture.scripts.length, 1);
  assert.equal(fixture.scripts[0].src, fixture.amapSdkUrl(key));
  assert.equal(fixture.scripts[0].src, "https://webapi.amap.com/maps?v=2.0&key=test%2Fkey");
  assert.equal(fixture.requests.length, 0);
  fixture.sdkReady();
  for (const adapter of await Promise.all([first, second])) {
    assert.equal(await adapter.resolveAuthorizedLocation(), null);
  }
  assert.equal(fixture.requests.length, 0);
});

test("主动定位失败才请求 IP，不会返回默认地图中心作为用户位置", async () => {
  const fixture = setup();
  const creation = fixture.AmapWebAdapter.create({ key: "test-key" });
  fixture.sdkReady();
  const adapter = await creation;
  assert.equal(fixture.requests.length, 0);
  const location = adapter.resolveCurrentLocation();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fixture.requests[0].url, "/api/amap/ip-location");
  fixture.ipReady();
  const result = await location;
  assert.equal(result.approximate, true);
  assert.equal(result.coordinate.longitude, 111);
  assert.equal(result.coordinate.latitude, 31);
});

test("SDK 失败后重试不发起定位请求", async () => {
  const fixture = setup();
  const failed = fixture.AmapWebAdapter.create({ key: "test-key" });
  fixture.scripts[0].listeners.error(new Error("模拟 SDK 失败"));
  await assert.rejects(failed, { code: "LOAD_FAILED" });
  const retry = fixture.AmapWebAdapter.create({ key: "test-key" });
  fixture.sdkReady();
  assert.equal((await retry).provider, "amap");
  assert.equal(fixture.requests.length, 0);
});

test("缺少 Key 时不发起网络请求", async () => {
  const fixture = setup();
  await assert.rejects(fixture.AmapWebAdapter.create({ key: " " }), { code: "MISSING_KEY" });
  assert.equal(fixture.requests.length, 0);
  assert.equal(fixture.scripts.length, 0);
});
