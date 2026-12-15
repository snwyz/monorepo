import { Controller, Get, Param, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { isIP } from "node:net";
import { authorize, readPolicy } from "./quota";
import { getSupplierRedis } from "./redis-runtime";
import { getSharedTeslaData, SupplierDataError } from "./tesla-cache";
@Controller("supplier-data/tesla")
export class SupplierDataController {
  @Get(["directory", "details/:id"])
  async get(@Param("id") id: string | undefined, @Req() request: Request, @Res() response: Response) {
    response.setHeader("Cache-Control", "no-store");
    const key = process.env.SUPPLIER_GATEWAY_KEY;
    if (!authorize(request.header("x-roadbook-quota-key"), key) || key === process.env.AUTH_GATEWAY_KEY) return response.status(403).end();
    const ip = request.header("x-roadbook-client-ip") ?? "";
    if (!isIP(ip)) return response.status(400).end();
    try { response.json(await getSharedTeslaData(await getSupplierRedis(), readPolicy("tesla"), process.env.SUPPLIER_CACHE_NAMESPACE ?? "", ip, key!, id)); }
    catch (error) { response.setHeader("Retry-After", String(error instanceof SupplierDataError ? error.retryAfter : 5)); response.status(error instanceof SupplierDataError ? error.status : 503).end(); }
  }
}
