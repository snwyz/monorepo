#!/usr/bin/env python3
"""单篇笔记 GLM 实测：答案不进入提示词，密钥只由服务端运行环境使用。"""
import argparse
import hashlib
import importlib.util
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

DOCS = Path("apps/roadbook-web/docs/迭代文档")
MODEL = "glm-5.3-flash"
OUTPUT = DOCS / "2026-10-13-GLM5.3Flash笔记路线实测.json"
SHARE = "https://xhslink.cn/o/3u3VWYpftCv"


class ProviderFailure(RuntimeError):
    def __init__(self, details):
        self.details = details
        super().__init__(json.dumps(details, ensure_ascii=False))


def local_request(base, payload=None):
    command = ["curl", "--max-time", "100", "--silent", "--show-error", base + "/api/route-import/glm-verification"]
    if payload is not None:
        command += ["-H", "Content-Type: application/json", "--data-binary", "@-"]
    response = subprocess.run(command, input=json.dumps(payload, ensure_ascii=False).encode() if payload else None, capture_output=True, timeout=105)
    if response.returncode:
        raise RuntimeError("本地模型代理连接失败或超时")
    data = json.loads(response.stdout)
    if data.get("error"):
        raise ProviderFailure(data)
    return data


def note():
    path = Path(__file__).with_name("probe-xiaohongshu-note.py")
    spec = importlib.util.spec_from_file_location("note_probe", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.retrieve_note(SHARE)


def canonical(value):
    aliases = {"乌鲁木齐市": "乌鲁木齐", "福海县": "福海", "阿勒泰市": "阿勒泰", "铁热克提乡": "铁热克提", "白哈巴村": "白哈巴", "喀纳斯景区": "喀纳斯", "哈巴河县": "哈巴河", "布尔津县": "布尔津", "克拉玛依市": "克拉玛依", "精河县": "精河", "伊宁市": "伊宁", "特克斯": "特克斯八卦城", "特克斯县": "特克斯八卦城", "琼库什台村": "琼库什台", "巩留县": "巩留", "新源县": "新源", "那拉提镇": "那拉提", "巴音布鲁克镇": "巴音布鲁克", "天山神秘大峡谷": "库车大峡谷", "轮台县": "轮台", "塔里木胡杨林公园": "轮台胡杨林", "库尔勒市": "库尔勒"}
    return aliases.get(value, value)


def extraction_score(output, expected):
    visits = output.get("visits", [])
    matches = [i < len(visits) and canonical(visits[i].get("name")) == v["source_name"] for i, v in enumerate(expected)]
    return {"expected_visits": len(expected), "returned_visits": len(visits), "correct_positions": sum(matches), "exact_sequence": len(visits) == len(expected) and all(matches),
            "position_accuracy": round(sum(matches) / max(len(expected), len(visits), 1), 4),
            "incorrect_positions": [{"sequence": i+1, "expected": v["source_name"], "actual": visits[i].get("name") if i < len(visits) else None} for i, v in enumerate(expected) if not matches[i]],
            "shuttle_legs_expected": 2, "shuttle_legs_returned": sum(v.get("arrival_mode") == "shuttle_bus" for v in visits),
            "arrival_modes_correct": sum(i < len(visits) and visits[i].get("arrival_mode") == v["arrival_mode"] for i, v in enumerate(expected) if i > 0)}


def review_tasks():
    source = json.loads((DOCS / "2026-10-12-笔记链接导入验证结果.json").read_text())
    old = {m["source_name"]: m["candidates"] for m in source["place_matches"]}
    extra = {q["query"]: q["entries"] for q in json.loads((DOCS / "2026-10-12-景区入口查询证据.json").read_text())}
    configs = {"果子沟": "果子沟观景台停车场", "轮台胡杨林": "塔里木胡杨林公园停车场", "白哈巴": "白哈巴村停车场", "喀纳斯": "喀纳斯换乘中心", "赛里木湖": "赛里木湖东门", "那拉提": "那拉提镇", "巴音布鲁克": "巴音布鲁克镇"}
    tasks = []
    for name, query in configs.items():
        candidates = {str(c["id"]): c for c in old[name] + extra[query] if c.get("id") and c.get("location")}
        # 固定打散，避免选择列表第一项即可命中；不附带已选落点。
        candidates = sorted(candidates.values(), key=lambda c: hashlib.sha256((name+str(c["id"])).encode()).hexdigest())
        tasks.append({"source_name": name, "candidates": [{k: c.get(k) for k in ("id", "name", "district", "adcode", "location", "address", "type")} for c in candidates]})
    refs = json.loads((DOCS / "2026-10-12-笔记道路约束核验.json").read_text())
    duku = next(l for l in refs["legs"] if l["id"] == "leg-21")
    roads = [{"id": "road-a", "from": "巴音布鲁克", "to": "库车大峡谷", "distance_meters": 705600,
              "road_sections": [{"ref": "G216", "distance_meters": 162000}, {"ref": "G218", "distance_meters": 146000}, {"ref": "G217", "distance_meters": 28000}], "source": "此前真实高德绕行结果的取整摘要"},
             {"id": "road-b", "from": "巴音布鲁克", "to": "库车大峡谷", "distance_meters": duku["distance_meters"], "road_sections": duku["roads"], "source": "OSM 道路参考形状，不表示实时通行"}]
    return tasks, roads


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base-url", default="http://127.0.0.1:3000", choices=["http://127.0.0.1:3000", "http://127.0.0.1:3001"])
    args = parser.parse_args()
    readiness = local_request(args.base_url)
    if not readiness.get("configured"):
        print(json.dumps({"status": "waiting_for_server_api_key"}))
        return
    if readiness.get("model") != MODEL:
        raise RuntimeError("本地验证接口尚未切换到指定模型")
    content = note()
    if content["note_id"] != "6accc28f000000001b023b6e":
        raise RuntimeError("读取笔记标识不一致")
    description = content["description"]
    report = {"model": MODEL, "note_id": content["note_id"], "status": "running", "tested_at": datetime.now(timezone.utc).isoformat(), "note_sha256": hashlib.sha256(description.encode()).hexdigest(), "note_chars": len(description), "request_settings": {"reasoning_effort": "high", "max_tokens": 10000, "max_successful_calls": 2}, "scope": "仅单篇正文；不测 OCR，不以当前封闭状态限制路线；不代表批量准确率"}
    OUTPUT.write_text(json.dumps(report, ensure_ascii=False, indent=2)+"\n")
    note_input = {"id": content["note_id"], "title": content["title"], "text": description, "images": []}
    print("开始第 1 次模型调用：仅原文提取", flush=True)
    extraction = local_request(args.base_url, {"stage": "extract", "note": note_input})
    expected = json.loads((DOCS / "2026-10-12-笔记链接导入验证结果.json").read_text())["route_extraction"]["visits"]
    report["extraction"] = extraction
    report["extraction_score"] = extraction_score(extraction["output"], expected)
    OUTPUT.write_text(json.dumps(report, ensure_ascii=False, indent=2)+"\n")
    print(json.dumps({"extraction_score": report["extraction_score"], "usage": extraction["usage"], "elapsed_ms": extraction["elapsed_ms"]}, ensure_ascii=False), flush=True)
    tasks, roads = review_tasks()
    place_tasks = [{"sourceName": t["source_name"], "candidates": [{"id": c["id"], "name": c["name"], "coordinate": [float(n) for n in c["location"].split(",")], "kind": "other", **{k: c[k] for k in ("district", "address") if c.get(k)}} for c in t["candidates"]]} for t in tasks]
    road_tasks = [{"id": "duku-south", "requirementName": "独库南段", "fromName": "巴音布鲁克", "toName": "库车大峡谷", "requiredRefs": ["G217"], "minimumCoverageRatio": 0.7, "candidates": [{"id": r["id"], "distanceMeters": r["distance_meters"], "source": "routing" if r["id"] == "road-a" else "reference", "sections": [{"ref": s.get("ref", ""), "name": s.get("name", ""), "distanceMeters": s["distance_meters"]} for s in r["road_sections"]]} for r in roads]}]
    print("开始第 2 次模型调用：地点候选与道路核对", flush=True)
    review = local_request(args.base_url, {"stage": "review", "note": note_input, "evidence": {"placeTasks": place_tasks, "roadTasks": road_tasks}})
    report["review"] = review
    report["status"] = "completed_needs_independent_review"
    OUTPUT.write_text(json.dumps(report, ensure_ascii=False, indent=2)+"\n")
    print(json.dumps({"status": report["status"], "usage": review["usage"], "elapsed_ms": review["elapsed_ms"], "report": str(OUTPUT)}, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, KeyError, subprocess.SubprocessError) as error:
        if OUTPUT.exists():
            report = json.loads(OUTPUT.read_text())
            if report.get("status") == "running":
                report["status"] = "failed_before_completion"
                report["failure"] = error.details if isinstance(error, ProviderFailure) else {"reason": str(error)}
                report["failure"]["stage"] = "review" if "extraction" in report else "extract"
                report["failure"]["model_output_obtained"] = "extraction" in report
                if isinstance(error, ProviderFailure) and error.details.get("provider_code") == "1305":
                    report["status"] = "blocked_by_provider_capacity"
                OUTPUT.write_text(json.dumps(report, ensure_ascii=False, indent=2)+"\n")
        print(json.dumps({"status": "failed", "reason": str(error)}, ensure_ascii=False))
        raise SystemExit(1)
