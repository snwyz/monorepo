import { type NextRequest, NextResponse } from "next/server";
import { parseRouteCoordinate } from "@/lib/map-routing/route-request";

import { requestAmapWebService } from "@/lib/amap/amap-web-service";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const keywords = request.nextUrl.searchParams.get("q")?.trim() ?? "";
  const location = parseRouteCoordinate(request.nextUrl.searchParams.get("location"));
  if (keywords.length < 2 || keywords.length > 80) {
    return NextResponse.json({ status: "0", info: "搜索关键词长度无效" }, { status: 400 });
  }
  try {
    const result = await requestAmapWebService("/v3/assistant/inputtips", {
      keywords,
      location: location ? `${location[1]},${location[0]}` : undefined,
      datatype: "poi",
      citylimit: "false",
    });
    return NextResponse.json(result.data, { status: result.ok ? 200 : 502 });
  } catch {
    return NextResponse.json({ status: "0", info: "地点搜索服务不可用" }, { status: 502 });
  }
}
