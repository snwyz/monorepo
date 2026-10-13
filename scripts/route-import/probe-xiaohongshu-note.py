#!/usr/bin/env python3
"""笔记链接只读验证：仅解析公开手机页，不执行页面脚本、不使用登录凭据。"""

import argparse
import json
import re
import subprocess
import time
import uuid
from pathlib import Path
from datetime import datetime, timezone
from urllib.parse import urlencode, urlsplit, urlunsplit


MOBILE_USER_AGENT = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 "
    "Mobile/15E148 Safari/604.1"
)


def read_json_object(text, start):
    """读取平衡 JSON 对象；遇到非 JSON 表达式拒绝解析，不使用 eval。"""
    depth = 0
    in_string = False
    escaped = False
    for index in range(start, len(text)):
        char = text[index]
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return json.loads(text[start:index + 1])
    raise ValueError("笔记数据对象不完整")


def retrieve_note(share_text):
    match = re.search(r"https://xhslink\.cn/[^\s\"<>]+", share_text)
    if not match:
        raise ValueError("未找到支持的分享短链接")
    share_url = match.group(0)
    response = subprocess.run(
        ["curl", "-L", "--max-time", "15", "--max-redirs", "5",
         "--proto", "=https", "--proto-redir", "=http,https",
         "--silent", "--show-error", "--max-filesize", "2097152",
         "-b", "", "-A", MOBILE_USER_AGENT,
         "-w", "\n__NOTE_PROBE__%{http_code}\t%{url_effective}", share_url],
        capture_output=True, timeout=20, check=True,
    )
    body, separator, metrics = response.stdout.decode("utf-8").rpartition(
        "\n__NOTE_PROBE__"
    )
    if not separator:
        raise ValueError("缺少响应摘要")
    status, _, final_url = metrics.partition("\t")
    final_path = urlsplit(final_url).path
    if status != "200" or final_path == "/login":
        raise ValueError("笔记读取未成功或需要登录")
    state = re.search(r"window\.__INITIAL_STATE__\s*=\s*(.*?)</script>", body, re.S)
    if not state:
        raise ValueError("页面缺少预置数据")
    # 手机分享页：noteData.data.noteData。只解析笔记子对象，隔离外围 JS 表达式。
    note = None
    for candidate in re.finditer(r'"data"\s*:\s*\{\s*"noteData"\s*:\s*\{', state.group(1)):
        candidate_note = read_json_object(state.group(1), candidate.end() - 1)
        if isinstance(candidate_note, dict) and candidate_note.get("title"):
            note = candidate_note
            break
    if not note:
        raise ValueError("未找到真实笔记正文，不能以 HTTP 200 作为成功依据")
    note_id = final_path.rstrip("/").split("/")[-1]
    identities = [note.get(key) for key in ("id", "noteId") if note.get(key)]
    if identities and note_id not in identities:
        raise ValueError("返回的笔记与目标地址不一致")
    images = note.get("imageList", [])
    result = {
        "task_id": str(uuid.uuid4()),
        "verified_at_utc": datetime.now(timezone.utc).isoformat(),
        "task_status": "content_obtained",
        "note_id": note_id,
        "title": note.get("title"),
        "description": note.get("desc", ""),
        "description_chars": len(note.get("desc", "")),
        "image_count": len(images),
        "images": images,
        "note_field_names": list(note),
    }
    return result


def extract_route(description):
    """本样本含明确日编号和箭头，使用规则提取；不把正文回忆或话题当作途经点。"""
    visits = []
    roads = []
    activities = []
    for day, route in re.findall(r"^D(\d+)[｜|]\s*(.+)$", description, re.M):
        if "→" not in route and "⇄" not in route:
            activities.append({"source_day": int(day), "reason": "原地活动，没有地点间移动"})
            continue
        shuttle = "区间车" in route
        round_trip = "⇄" in route
        route = re.sub(r"[（(].*?[）)]", "", route)
        items = [item.strip() for item in re.split(r"→|⇄", route) if item.strip()]
        places = []
        for item in items:
            if any(keyword in item for keyword in ("高速", "公路", "独库南段")):
                roads.append({"source_day": int(day), "name": item, "status": "道路约束待落实"})
            else:
                places.append(item)
        if round_trip:
            places += places[-2::-1]
        for index, name in enumerate(places):
            # 只合并相邻天交接的同一个地点，保留区间车往返和最终返回起点。
            if index == 0 and visits and visits[-1]["source_name"] == name:
                continue
            visits.append({
                "sequence": len(visits) + 1,
                "source_day": int(day),
                "source_name": name,
                "arrival_mode": "shuttle_bus" if shuttle else "driving",
            })
    return {"visits": visits, "road_requirements": roads, "excluded_activities": activities}


def verify_images(images):
    """图片只在内存读取；验证文件头和大小，不保存作者图片或签名 URL。"""
    results = []
    for index, image in enumerate(images, 1):
        url = image.get("url") or image.get("urlDefault")
        if not url:
            results.append({"index": index, "status": "missing_url"})
            continue
        parts = urlsplit(url)
        if parts.scheme not in ("https", "http") or not (parts.hostname or "").endswith(".xhscdn.com"):
            results.append({"index": index, "status": "unexpected_host"})
            continue
        url = urlunsplit(("https", parts.netloc, parts.path, parts.query, ""))
        response = subprocess.run(
            ["curl", "--max-time", "10", "--max-filesize", "5242880",
             "--silent", "--show-error", "-A", MOBILE_USER_AGENT,
             "-w", "\n__IMAGE_PROBE__%{http_code}\t%{content_type}", url],
            capture_output=True, timeout=15,
        )
        data, _, metrics = response.stdout.rpartition(b"\n__IMAGE_PROBE__")
        http_status, _, content_type = metrics.decode("utf-8", "replace").partition("\t")
        image_format = (
            "jpeg" if data.startswith(b"\xff\xd8\xff") else
            "png" if data.startswith(b"\x89PNG\r\n\x1a\n") else
            "webp" if data.startswith(b"RIFF") and data[8:12] == b"WEBP" else
            "unknown"
        )
        results.append({
            "index": index, "http_status": http_status,
            "content_type": content_type, "bytes": len(data), "format": image_format,
            "status": "readable" if response.returncode == 0 and http_status == "200" and image_format != "unknown" else "failed",
        })
        time.sleep(0.1)
    return results


def match_places(visits, base_url):
    """复用现有本地代理，保留候选供核验，不把第一项自动当作正确入口。"""
    parts = urlsplit(base_url)
    if parts.scheme != "http" or parts.hostname != "127.0.0.1" or parts.path not in ("", "/"):
        raise ValueError("本验证仅允许调用本机地图代理")
    matches = []
    for name in dict.fromkeys(visit["source_name"] for visit in visits):
        url = base_url.rstrip("/") + "/api/amap/suggestion?" + urlencode({"q": name})
        response = subprocess.run(
            ["curl", "--max-time", "8", "--silent", "--show-error", url],
            capture_output=True, timeout=12,
        )
        try:
            payload = json.loads(response.stdout)
            candidates = [
                {key: item.get(key) for key in ("id", "name", "district", "adcode", "location")}
                for item in payload.get("tips", [])
                if "新疆" in item.get("district", "") and item.get("id") and item.get("location")
            ]
            matches.append({
                "source_name": name, "provider_status": payload.get("status"),
                "provider_info": payload.get("info"), "candidates": candidates,
                "status": "candidates_obtained" if candidates else "needs_review",
            })
        except (ValueError, TypeError):
            matches.append({"source_name": name, "status": "query_failed"})
        time.sleep(0.45)
    return matches


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("share_text", help="用户分享的文字或短链接")
    parser.add_argument("--include-description", action="store_true", help="只读分析时显示正文")
    parser.add_argument("--verify-images", action="store_true", help="检查全部图片可读取")
    parser.add_argument("--map-base-url", help="已启动的本机 Web 服务地址")
    parser.add_argument("--report", help="保存不含正文、用户信息和签名 URL 的验证结果")
    args = parser.parse_args()
    task_id = str(uuid.uuid4())
    stages = ["received"]
    try:
        result = retrieve_note(args.share_text)
        result["task_id"] = task_id
        stages.append("content_obtained")
        result["route_extraction"] = extract_route(result["description"])
        stages.append("route_order_extracted")
        if args.verify_images:
            result["image_verification"] = verify_images(result["images"])
            stages.append("images_checked")
        if args.map_base_url:
            result["place_matches"] = match_places(result["route_extraction"]["visits"], args.map_base_url)
            stages.append("place_candidates_checked")
        result["task_status"] = "awaiting_route_review"
        result["task_stages"] = stages
        # 图片签名 URL、用户信息和分享参数不进入输出或验证记录。
        result["image_dimensions"] = [
            {"width": image.get("width"), "height": image.get("height")}
            for image in result.pop("images")
        ]
        if not args.include_description:
            result.pop("description")
        if args.report:
            report = dict(result)
            report.pop("description", None)
            Path(args.report).write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
            print(json.dumps({"report": args.report, "task_id": task_id, "task_status": result["task_status"], "visit_count": len(result["route_extraction"]["visits"]), "unique_place_count": len(set(visit["source_name"] for visit in result["route_extraction"]["visits"])), "image_count": result["image_count"]}, ensure_ascii=False))
            return
        print(json.dumps(result, ensure_ascii=False, indent=2))
    except (ValueError, subprocess.SubprocessError, UnicodeError) as error:
        print(json.dumps({"task_status": "content_failed", "error_type": type(error).__name__}, ensure_ascii=False))
        raise SystemExit(1)


if __name__ == "__main__":
    main()
