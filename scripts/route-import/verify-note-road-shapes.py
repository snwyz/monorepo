#!/usr/bin/env python3
"""核验笔记道路意图，使用 OSM 道路参考几何；不提供实时导航语义。"""
import json
import math
import subprocess
from pathlib import Path

DOCS = Path("apps/roadbook-web/docs/迭代文档")
OUTPUT = DOCS / "2026-10-12-笔记道路约束核验.json"


def wgs_to_gcj(point):
    """复用项目已有公开近似模型；模型误差不代表真实测量精度。"""
    lon, lat = point
    if lon < 72.004 or lon > 137.8347 or lat < .8293 or lat > 55.8271:
        return point
    x, y, pi = lon - 105, lat - 35, math.pi
    common = (20 * math.sin(6*x*pi) + 20 * math.sin(2*x*pi)) * 2/3
    dy = -100 + 2*x + 3*y + .2*y*y + .1*x*y + .2*math.sqrt(abs(x)) + common
    dy += (20*math.sin(y*pi) + 40*math.sin(y/3*pi)) * 2/3
    dy += (160*math.sin(y/12*pi) + 320*math.sin(y*pi/30)) * 2/3
    dx = 300 + x + 2*y + .1*x*x + .1*x*y + .1*math.sqrt(abs(x)) + common
    dx += (20*math.sin(x*pi) + 40*math.sin(x/3*pi)) * 2/3
    dx += (150*math.sin(x/12*pi) + 300*math.sin(x/30*pi)) * 2/3
    rad = lat*pi/180
    magic = 1 - .006693421622965943 * math.sin(rad)**2
    root = math.sqrt(magic)
    dy = dy*180 / (6378245*(1-.006693421622965943)/(magic*root)*pi)
    dx = dx*180 / (6378245/root*math.cos(rad)*pi)
    return [lon+dx, lat+dy]


def gcj_to_wgs(point):
    guess = list(point)
    for _ in range(8):
        projected = wgs_to_gcj(guess)
        error = [projected[i]-point[i] for i in (0, 1)]
        guess = [guess[i]-error[i] for i in (0, 1)]
        if max(map(abs, error)) < 1e-7:
            break
    return guess


def collect():
    route = json.loads((DOCS / "2026-10-12-笔记链接完整路线验证结果.json").read_text())
    visits = {v["id"]: v for v in route["visits"]}
    previous = json.loads(OUTPUT.read_text()) if OUTPUT.exists() else {"legs": []}
    report = {"source": "OpenStreetMap / OSRM", "attribution": "© OpenStreetMap contributors", "source_url": "https://www.openstreetmap.org/copyright", "coordinate_system": "GCJ-02（由 WGS84 近似转换）", "usage": "用于笔记路线的道路形状参考，不表示作者 GPS 轨迹或实时通行状态", "legs": []}
    for leg_id in ["leg-1", "leg-20", "leg-21"]:
        leg = next(l for l in route["legs"] if l["id"] == leg_id)
        points = [gcj_to_wgs(visits[leg[k]]["coordinate"]) for k in ("from_id", "to_id")]
        coords = ";".join(",".join(f"{x:.6f}" for x in p) for p in points)
        cached = next((l for l in previous["legs"] if l["id"] == leg_id and l["wgs_request_coordinates"] == coords), None)
        if cached:
            result = cached
        else:
            url = "https://router.project-osrm.org/route/v1/driving/"+coords+"?overview=full&geometries=geojson&steps=true"
            response = subprocess.run(["curl", "--max-time", "25", "--max-filesize", "2000000", "--silent", "--show-error", url], capture_output=True, timeout=30)
            if response.returncode:
                raise RuntimeError("OSRM 道路核验请求失败")
            data = json.loads(response.stdout)
            if data["code"] != "Ok":
                raise RuntimeError("OSRM 未返回道路")
            path = data["routes"][0]
            roads = [{"name": s.get("name", ""), "ref": s.get("ref", ""), "distance_meters": s["distance"]} for l in path["legs"] for s in l["steps"]]
            result = {"id": leg_id, "wgs_request_coordinates": coords, "distance_meters": path["distance"], "path": [wgs_to_gcj(p) for p in path["geometry"]["coordinates"]], "roads": roads}
        report["legs"].append(result)
        OUTPUT.write_text(json.dumps(report, ensure_ascii=False, separators=(",", ":"))+"\n")
        print(json.dumps({"leg": leg_id, "km": round(result["distance_meters"]/1000, 1), "refs": list({r["ref"] for r in result["roads"] if r["ref"]})}, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    collect()
