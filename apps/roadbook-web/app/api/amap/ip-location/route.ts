import { visitorIpv4, withSupplierQuota } from "@/infrastructure/supplier-usage/supplier-quota";
import { NextResponse } from "next/server";

import { requestAmapWebService } from "@/lib/amap/amap-web-service";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

async function handleGET(request: Request) {
  const ip = visitorIpv4(request);
  if (!ip) return NextResponse.json({ status: "0", info: "没有可用的访客 IPv4 地址" }, { status: 422, headers });
  try {
    const result = await requestAmapWebService("/v3/ip", { ip });
    return NextResponse.json(result.data, { status: result.ok ? 200 : 502, headers });
  } catch {
    return NextResponse.json({ status: "0", info: "IP 定位服务不可用" }, { status: 502, headers });
  }
}

export const GET = withSupplierQuota(handleGET);
