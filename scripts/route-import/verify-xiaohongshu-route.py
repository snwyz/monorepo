#!/usr/bin/env python3
"""使用已读取的真实笔记证据，逐段验证完整路线；不访问环境文件或登录凭据。"""
import json
import math
import subprocess
import time
from pathlib import Path

DOCS = Path("apps/roadbook-web/docs/迭代文档")
OUTPUT = DOCS / "2026-10-12-笔记链接完整路线验证结果.json"
BASE = "http://127.0.0.1:3000/api/route-import/verification"


def request(payload):
    result = subprocess.run(["curl", "--max-time", "15", "--silent", "--show-error", "-H", "Content-Type: application/json", "--data-binary", json.dumps(payload), BASE], capture_output=True, timeout=20)
    if result.returncode:
        raise RuntimeError("地图请求超时或连接失败")
    try:
        data = json.loads(result.stdout)
    except ValueError:
        raise RuntimeError("地图代理返回非 JSON，需检查本地服务")
    time.sleep(.45)
    if data.get("status") != "1":
        raise RuntimeError("地图服务拒绝请求：" + str(data.get("info") or data.get("error")))
    return data


def simplify(points, tolerance=15):
    """按约 15 米抽稀，保留折线首尾；里程仍采用供应商算路字段。"""
    if len(points) < 3:
        return points
    latitude = sum(p[1] for p in points) / len(points)
    sx = 111320 * math.cos(math.radians(latitude))
    sy = 111320
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        ax, ay = points[first][0] * sx, points[first][1] * sy
        bx, by = points[last][0] * sx, points[last][1] * sy
        dx, dy = bx - ax, by - ay
        longest, index = 0, None
        for i in range(first + 1, last):
            px, py = points[i][0] * sx, points[i][1] * sy
            t = max(0, min(1, ((px-ax)*dx + (py-ay)*dy) / (dx*dx+dy*dy))) if dx*dx+dy*dy else 0
            distance = math.hypot(px-ax-t*dx, py-ay-t*dy)
            if distance > longest:
                longest, index = distance, i
        if longest > tolerance and index is not None:
            keep.add(index)
            stack.extend([(first, index), (index, last)])
    return [points[i] for i in sorted(keep)]


def coordinate(location):
    return [float(x) for x in location.split(",")]


def build():
    source = json.loads((DOCS / "2026-10-12-笔记链接导入验证结果.json").read_text())
    entries = json.loads((DOCS / "2026-10-12-景区入口查询证据.json").read_text())
    old_matches = {m["source_name"]: m["candidates"] for m in source["place_matches"]}
    evidence = {m["query"]: m["entries"] for m in entries}
    city = request({"operation": "district", "query": "乌鲁木齐市"})["districts"][0]
    anchors = {"乌鲁木齐": {"name": city["name"], "location": city["center"], "id": city["adcode"], "precision": "city_reference"}}
    c = evidence["克拉玛依市"][0]
    anchors["克拉玛依"] = {"name": c["name"], "location": c["center"], "id": c["adcode"], "precision": "city_reference"}
    # 选择证据中的明确县市本体，不使用站点或河流同名项。
    administrative = {"福海": "福海县", "阿勒泰": "阿勒泰市", "哈巴河": "哈巴河县", "布尔津": "布尔津县", "精河": "精河县", "温泉县": "温泉县", "伊宁": "伊宁市", "巩留": "巩留县", "新源": "新源县", "轮台": "轮台县", "库尔勒": "库尔勒市"}
    for name, exact in administrative.items():
        match = next(m for m in old_matches[name] if m["name"] == exact)
        anchors[name] = {**match, "precision": "city_reference"}
    anchors["铁热克提"] = {**next(m for m in old_matches["铁热克提"] if m["name"] == "铁热克提乡人民政府"), "precision": "town_reference"}
    anchors["特克斯八卦城"] = {**next(m for m in old_matches["特克斯八卦城"] if m["name"] == "特克斯八卦城"), "precision": "area_reference"}
    selected = {
        "白哈巴": ("白哈巴村停车场", "白哈巴村停车场", "parking_reference"),
        "喀纳斯": ("喀纳斯换乘中心", "喀纳斯换乘中心", "shuttle_reference"),
        "赛里木湖": ("赛里木湖东门", "赛里木湖国家级风景名胜区东门新游客中心停车场", "entrance_reference"),
        "果子沟": ("果子沟观景台停车场", "果子沟观景台地上停车场", "parking_reference"),
        "琼库什台": ("琼库什台游客服务中心", "琼库什台游客服务中心", "entrance_reference"),
        "那拉提": ("那拉提镇", "那拉提镇人民政府", "town_reference"),
        "巴音布鲁克": ("巴音布鲁克镇", "巴音布鲁克镇人民政府", "town_reference"),
        "库车大峡谷": ("天山神秘大峡谷停车场", "天山神秘大峡谷停车场", "parking_reference"),
        "轮台胡杨林": ("塔里木胡杨林公园停车场", "塔里木胡杨林公园停车场", "parking_reference"),
    }
    for name, (query, exact, precision) in selected.items():
        anchors[name] = {**next(m for m in evidence[query] if m["name"] == exact), "precision": precision}
    visits = [{**v, "id": "visit-"+str(v["sequence"]), "match_name": anchors[v["source_name"]]["name"], "coordinate": coordinate(anchors[v["source_name"]]["location"]), "poi_id": anchors[v["source_name"]]["id"], "precision": anchors[v["source_name"]]["precision"], "needs_author_confirmation": True} for v in source["route_extraction"]["visits"]]
    road_anchor = next(m for m in evidence["阿禾公路"] if m.get("type", "").endswith("道路名"))
    report = {"title": source["title"], "note_id": source["note_id"], "status": "calculating", "visits": visits, "legs": [], "road_requirements": source["route_extraction"]["road_requirements"], "road_anchor": {"name": "阿禾公路道路约束点", "coordinate": coordinate(road_anchor["location"]), "poi_id": road_anchor["id"]}, "disclaimer": "城市、村镇和景区入口采用参考落点，作者未提供精确停车或住宿位置；区间车连线仅示意。"}
    # 恢复已经成功的路段，避免重复调用地图服务。
    previous = json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {}
    reference_file = DOCS / "2026-10-12-笔记道路约束核验.json"
    references = json.loads(reference_file.read_text()) if reference_file.exists() else {"legs": []}
    for index, (start, end) in enumerate(zip(visits, visits[1:]), 1):
        request_data = {"operation": "driving", "origin": anchors[start["source_name"]]["location"], "destination": anchors[end["source_name"]]["location"], "strategy": "19"}
        requirement = None
        if index == 1:
            requirement = {"name": "S21沙漠高速", "aliases": ["S21", "阿乌高速", "沙漠高速"]}
        elif start["source_name"] == "阿勒泰" and end["source_name"] == "铁热克提":
            request_data.update(strategy="13", waypoints=[road_anchor["location"]])
            requirement = {"name": "阿禾公路", "aliases": ["阿禾公路", "G681", "681国道"]}
        elif start["source_name"] == "巴音布鲁克" and end["source_name"] == "库车大峡谷":
            request_data["strategy"] = "13"
            requirement = {"name": "独库南段", "aliases": ["独库公路", "G217", "217国道"]}
        leg = {"id": "leg-"+str(index), "from_id": start["id"], "to_id": end["id"], "from_name": start["source_name"], "to_name": end["source_name"], "mode": end["arrival_mode"]}
        reference = next((l for l in references["legs"] if l["id"] == leg["id"]), None)
        if leg["mode"] == "shuttle_bus":
            leg.update(status="unverified_shuttle", path=[start["coordinate"], end["coordinate"]], distance_meters=None, duration_seconds=None, annotation="区间车连接示意，实际站点和线路待确认")
        else:
            cached = next((l for l in previous.get("legs", []) if l.get("id") == leg["id"] and l.get("request") == request_data and l.get("status") in ("road_calculated", "road_reference")), None)
            if cached:
                leg = cached.get("original_calculation", cached)
            elif reference and leg["id"] in ("leg-20", "leg-21"):
                leg.update(status="road_reference", request=request_data)
            else:
                try:
                    data = request(request_data)
                    route = data["route"]["paths"][0]
                    path = []
                    roads = []
                    for step in route.get("steps", []):
                        if step.get("road"):
                            roads.append({"name": step["road"], "distance_meters": int(step.get("distance", 0))})
                        for pair in step.get("polyline", "").split(";"):
                            if pair:
                                point = coordinate(pair)
                                if not path or path[-1] != point:
                                    path.append(point)
                    if len(path) < 2:
                        raise RuntimeError("算路没有返回有效道路折线")
                    leg.update(status="road_calculated", request=request_data, path=simplify(path), distance_meters=int(route["distance"]), duration_seconds=int(route["duration"]), roads=roads, source_path_point_count=len(path))
                    if requirement:
                        matched = [r for r in roads if any(alias in r["name"] for alias in requirement["aliases"])]
                        leg["road_requirement"] = {**requirement, "matched_distance_meters": sum(r["distance_meters"] for r in matched), "matched": bool(matched)}
                except (RuntimeError, KeyError, IndexError, subprocess.SubprocessError) as error:
                    leg.update(status="failed", error=str(error), path=[])
        if leg["id"] in ("leg-20", "leg-21") and reference:
            matched = sum(r["distance_meters"] for r in reference["roads"] if "G217" in r["ref"].split("; "))
            if matched / reference["distance_meters"] < (.65 if leg["id"] == "leg-20" else .95):
                raise RuntimeError("独库参考道路未满足 G217 主要路段覆盖要求")
            leg = {**leg, "original_calculation": leg, "status": "road_reference", "path": simplify(reference["path"]), "distance_meters": round(reference["distance_meters"]), "duration_seconds": None,
                   "geometry_source": "OpenStreetMap / OSRM", "annotation": "按笔记道路意图生成的道路参考形状", "roads": reference["roads"], "road_requirement": {"name": "独库南段" if leg["id"] == "leg-21" else "那拉提—巴音布鲁克 G217", "matched": True, "matched_distance_meters": round(matched), "verification_source": "OSM 道路编号与主要里程覆盖"}}
        elif leg["id"] == "leg-1" and reference:
            matched = sum(r["distance_meters"] for r in reference["roads"] if "S21" in r["ref"].split("; "))
            leg["road_requirement"] = {"name": "S21沙漠高速", "matched": matched > 250000, "matched_distance_meters": round(matched), "verification_source": "OSM 独立道路编号核对；展示沿用高德道路"}
        elif requirement and leg.get("status") == "road_calculated":
            matched = sum(r["distance_meters"] for r in leg["roads"] if any(alias in r["name"] for alias in requirement["aliases"]))
            leg["road_requirement"] = {**requirement, "matched_distance_meters": matched, "matched": matched > 150000}
        report["legs"].append(leg)
        print(json.dumps({"leg": index, "from": start["source_name"], "to": end["source_name"], "status": leg["status"], "km": round(leg.get("distance_meters", 0)/1000, 1) if leg.get("distance_meters") is not None else None, "road_requirement": leg.get("road_requirement"), "error": leg.get("error")}, ensure_ascii=False), flush=True)
    driving = [l for l in report["legs"] if l["mode"] == "driving"]
    report.update(status="preview_ready" if all(l["status"] in ("road_calculated", "road_reference") for l in driving) else "partial_preview", driving_distance_meters=sum(l.get("distance_meters") or 0 for l in driving), driving_duration_seconds=None if any(l.get("duration_seconds") is None for l in driving) else sum(l["duration_seconds"] for l in driving), calculated_driving_legs=sum(l["status"] in ("road_calculated", "road_reference") for l in driving), reference_driving_legs=sum(l["status"] == "road_reference" for l in driving), shuttle_legs=sum(l["mode"] == "shuttle_bus" for l in report["legs"]), control_point_count=len(visits), attribution="部分道路参考形状 © OpenStreetMap contributors")
    OUTPUT.write_text(json.dumps(report, ensure_ascii=False, separators=(",", ":"))+"\n")
    print(json.dumps({"status": report["status"], "driving_legs": report["calculated_driving_legs"], "shuttle_legs": report["shuttle_legs"], "points": len(visits), "km": round(report["driving_distance_meters"]/1000, 1)}, ensure_ascii=False))


if __name__ == "__main__":
    build()
