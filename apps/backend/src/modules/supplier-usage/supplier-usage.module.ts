import { SupplierDataController } from "./supplier-data.controller";
import { Controller, Get, Module, OnApplicationShutdown, Param, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { getSupplierRedis, closeSupplierRedis } from "./redis-runtime";
import { acquireSupplierPermit, reportSupplierOutcome, protectionKeys } from "./protection";
import { authorize, readPolicy, suppliers } from "./quota";
@Controller("supplier-usage")
class SupplierUsageController {
  @Post(":supplier")
  async consume(@Param("supplier") supplier: string, @Req() request: Request, @Res() response: Response) {
    const started = Date.now();
    response.setHeader("Cache-Control", "no-store");
    if (!authorize(request.header("x-roadbook-quota-key"), process.env.SUPPLIER_GATEWAY_KEY) || process.env.SUPPLIER_GATEWAY_KEY === process.env.AUTH_GATEWAY_KEY) return response.status(403).end();
    try {
      const policy = readPolicy(supplier);
      const permit = await acquireSupplierPermit(await getSupplierRedis(), supplier, policy, request.header("x-roadbook-client-ip") ?? "", process.env.SUPPLIER_GATEWAY_KEY!);
      if (permit.retryAfter) response.setHeader("Retry-After", String(permit.retryAfter));
      if (permit.token) response.setHeader("x-roadbook-quota-permit", permit.token);
      response.status(permit.status).end();
    } catch { response.setHeader("Retry-After", "5"); response.status(503).end(); }
    finally { console.info(JSON.stringify({ event: "supplier-quota", supplier: ["amap", "tencent", "tesla", "elevation"].includes(supplier) ? supplier : "unknown", status: response.statusCode, durationMs: Date.now() - started })); }
  }
  @Post(":supplier/outcome")
  async outcome(@Param("supplier") supplier: string, @Req() request: Request, @Res() response: Response) {
    response.setHeader("Cache-Control", "no-store");
    if (!authorize(request.header("x-roadbook-quota-key"), process.env.SUPPLIER_GATEWAY_KEY) || process.env.SUPPLIER_GATEWAY_KEY === process.env.AUTH_GATEWAY_KEY) return response.status(403).end();
    try { await reportSupplierOutcome(await getSupplierRedis(), supplier, readPolicy(supplier), request.header("x-roadbook-quota-permit") ?? "", request.header("x-roadbook-outcome") ?? ""); response.status(204).end(); }
    catch { response.status(503).end(); }
  }
  @Get(":supplier/metrics")
  async metrics(@Param("supplier") supplier: string, @Req() request: Request, @Res() response: Response) {
    response.setHeader("Cache-Control", "no-store");
    if (!authorize(request.header("x-roadbook-health-key"), process.env.HEALTH_GATEWAY_KEY)) return response.status(403).end();
    try { const keys = protectionKeys(supplier, readPolicy(supplier)); response.json({ supplier, day: new Date().toISOString().slice(0, 10), counters: await (await getSupplierRedis()).hgetall(keys.metrics) }); }
    catch { response.status(503).end(); }
  }
  @Get("ready")
  async ready(@Req() request: Request, @Res() response: Response) {
    response.setHeader("Cache-Control", "no-store");
    if (!authorize(request.header("x-roadbook-quota-key"), process.env.SUPPLIER_GATEWAY_KEY) || process.env.SUPPLIER_GATEWAY_KEY === process.env.AUTH_GATEWAY_KEY) return response.status(403).end();
    try {
      const configured = Object.keys(JSON.parse(process.env.SUPPLIER_QUOTA_POLICIES ?? "{}"));
      if (!configured.length || configured.some(name => !suppliers.includes(name as typeof suppliers[number]))) throw new Error("供应商配置无效");
      configured.forEach(name => readPolicy(name));
      if (configured.includes("tesla") && !/^[a-z0-9-]{1,48}$/.test(process.env.SUPPLIER_CACHE_NAMESPACE ?? "")) throw new Error("缓存命名空间无效");
      await (await getSupplierRedis()).ping(); response.status(204).end();
    } catch { response.status(503).end(); }
  }
}
@Module({ controllers: [SupplierUsageController, SupplierDataController] })
export class SupplierUsageModule implements OnApplicationShutdown {
  onApplicationShutdown() { closeSupplierRedis(); }
}
