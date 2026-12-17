import { NextRequest, NextResponse } from "next/server";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { requestAmapWebService } from "@/lib/amap/amap-web-service";

export const runtime = "nodejs";

function isLocalVerification(request: NextRequest) {
  return process.env.NODE_ENV === "development"
    && ["127.0.0.1", "localhost", "::1", "[::1]"].includes(request.nextUrl.hostname);
}

export async function GET(request: NextRequest) {
  if (!isLocalVerification(request)) return new Response(null, { status: 404 });
  try {
    const report = await readFile(join(process.cwd(), "docs/迭代文档/2026-10-12-笔记链接完整路线验证结果.json"), "utf8");
    return new Response(report, { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  } catch {
    return NextResponse.json({ error: "完整路线验证结果尚未生成" }, { status: 404 });
  }
}

function coordinate(value: unknown): value is string {
  if (typeof value !== "string" || !/^-?\d+(?:\.\d{1,6})?,-?\d+(?:\.\d{1,6})?$/.test(value)) return false;
  const [longitude, latitude] = value.split(",").map(Number);
  return longitude >= -180 && longitude <= 180 && latitude >= -90 && latitude <= 90;
}

export async function POST(request: NextRequest) {
  if (!isLocalVerification(request)) return new Response(null, { status: 404 });
  try {
    const input = await request.json();
    let path: Parameters<typeof requestAmapWebService>[0];
    let params: Record<string, string | undefined>;
    if (input.operation === "district" && typeof input.query === "string" && input.query.length > 0 && input.query.length <= 40) {
      path = "/v3/config/district";
      params = { keywords: input.query, subdistrict: "0", extensions: "base" };
    } else if (input.operation === "places" && typeof input.query === "string" && input.query.length >= 2 && input.query.length <= 80
      && typeof input.adcode === "string" && /^65\d{4}$/.test(input.adcode)) {
      path = "/v3/place/text";
      params = { keywords: input.query, city: input.adcode, citylimit: "true", offset: "10", extensions: "all" };
    } else if (input.operation === "driving" && coordinate(input.origin) && coordinate(input.destination)
      && (input.waypoints === undefined || Array.isArray(input.waypoints) && input.waypoints.length <= 16 && input.waypoints.every(coordinate))) {
      path = "/v3/direction/driving";
      params = { origin: input.origin, destination: input.destination, strategy: ["10", "13", "19", "20"].includes(input.strategy) ? input.strategy : "19",
        waypoints: input.waypoints?.join(";"), extensions: "all", nosteps: "0" };
    } else {
      return NextResponse.json({ error: "验证操作或参数无效" }, { status: 400 });
    }
    const result = await requestAmapWebService(path, params);
    return NextResponse.json(result.data, { status: result.ok ? 200 : 502 });
  } catch {
    return NextResponse.json({ error: "验证服务请求失败" }, { status: 502 });
  }
}
