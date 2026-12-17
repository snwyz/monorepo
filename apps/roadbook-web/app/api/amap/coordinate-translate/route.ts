import { parseRouteCoordinate } from "@/lib/map-routing/route-request";
import { withSupplierQuota } from "@/infrastructure/supplier-usage/supplier-quota";
import { type NextRequest, NextResponse } from "next/server";

import { requestAmapWebService } from "@/lib/amap/amap-web-service";

export const runtime = "nodejs";

async function handleGET(request: NextRequest) {
  const coordinate = parseRouteCoordinate(request.nextUrl.searchParams.get("location"));
  if (!coordinate) {
    return NextResponse.json({ status: "0", info: "坐标格式无效" }, { status: 400 });
  }
  const [latitude, longitude] = coordinate;
  try {
    const result = await requestAmapWebService("/v3/assistant/coordinate/convert", {
      locations: `${longitude},${latitude}`,
      coordsys: "gps",
    });
    return NextResponse.json(result.data, { status: result.ok ? 200 : 502 });
  } catch {
    return NextResponse.json({ status: "0", info: "坐标转换服务不可用" }, { status: 502 });
  }
}

export const GET = withSupplierQuota(handleGET);
