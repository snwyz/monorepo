import { visitorIpv4, withSupplierQuota } from "@/infrastructure/supplier-usage/supplier-quota";
import { type NextRequest, NextResponse } from "next/server";

import {
  createAmapAuthenticatedUrl,
  getAmapJsCredentials,
  hasInvalidAmapSignature,
} from "@/lib/amap/amap-web-service";

export const runtime = "nodejs";

const allowedPaths = new Set([
  "v3/assistant/coordinate/convert",
  "v3/assistant/inputtips",
  "v3/direction/driving",
  "v3/geocode/regeo",
  "v3/ip",
  "v4/map/styles",
]);

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

async function handleGET(request: NextRequest, context: RouteContext) {
  const { path: segments } = await context.params;
  const path = segments.join("/");
  if (!allowedPaths.has(path)) {
    return NextResponse.json({ status: "0", info: "不支持的高德服务路径" }, { status: 404 });
  }
  try {
    const host = path === "v4/map/styles" ? "webapi.amap.com" : "restapi.amap.com";
    const credentials = getAmapJsCredentials();
    const params = new URLSearchParams(request.nextUrl.searchParams);
    if (path === "v3/ip") {
      const ip = visitorIpv4(request);
      if (!ip) return NextResponse.json({ status: "0", info: "没有可用的访客 IPv4 地址" }, { status: 422 });
      params.set("ip", ip);
    }
    const requestUpstream = (mode: "jscode" | "signature") => fetch(
      createAmapAuthenticatedUrl(`https://${host}`, `/${path}`, params, mode, credentials),
      { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000) },
    );
    let response = await requestUpstream("jscode");
    let body = await response.arrayBuffer();
    const contentType = response.headers.get("content-type") ?? "application/json; charset=utf-8";
    if (contentType.includes("json")) {
      let invalidSignature = false;
      try {
        invalidSignature = hasInvalidAmapSignature(JSON.parse(new TextDecoder().decode(body)));
      } catch {
        // JSONP 或非标准响应保持原样返回给高德 SDK。
      }
      if (invalidSignature) {
        response = await requestUpstream("signature");
        body = await response.arrayBuffer();
      }
    }
    return new Response(body, {
      status: response.status,
      headers: {
        "cache-control": "no-store",
        "content-type": response.headers.get("content-type") ?? contentType,
      },
    });
  } catch {
    return NextResponse.json({ status: "0", info: "高德安全代理不可用" }, { status: 502 });
  }
}

export const GET = withSupplierQuota(handleGET);
