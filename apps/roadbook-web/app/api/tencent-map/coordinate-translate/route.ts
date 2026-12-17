import { parseRouteCoordinate } from "@/lib/map-routing/route-request";
import { withSupplierQuota } from "@/infrastructure/supplier-usage/supplier-quota";
import { type NextRequest, NextResponse } from "next/server";

import { requestTencentMapWebService } from "@/lib/tencent-map/tencent-map-web-service";

export const runtime = "nodejs";

async function handleGET(request: NextRequest) {
  const coordinate = parseRouteCoordinate(request.nextUrl.searchParams.get("location"));
  if (!coordinate) {
    return NextResponse.json(
      { status: 400, message: "待转换坐标格式无效" },
      { status: 400 },
    );
  }
  try {
    const result = await requestTencentMapWebService("/ws/coord/v1/translate", {
      locations: coordinate.join(","),
      type: "1",
    });
    return NextResponse.json(result.data, { status: result.ok ? 200 : 502 });
  } catch {
    return NextResponse.json({ status: 502, message: "坐标转换服务不可用" }, { status: 502 });
  }
}

export const GET = withSupplierQuota(handleGET);
