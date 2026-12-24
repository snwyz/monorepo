"""无种子目的地候选发现，Python 3.9+，仅使用标准库。
从仓库根目录运行 rtk python3 growthX/工具/地名发现.py
可指定批次目录和另一个 CSV 输出路径。输出为候选表，无原始标题和账号信息。
"""
import csv
import hashlib
import json
import math
from collections import Counter, defaultdict
from pathlib import Path
import re
import sys
import unicodedata

BATCH = Path("growthX-data/两步路/四川省/全部/综合排名/20261223_214715_939")
OUTPUT = Path(__file__).with_name("四川候选地名.csv")
FIELDS = ("序号", "候选词", "层级", "证据", "命中轨迹", "不同标题", "不同中文骨架",
          "主要市州", "主要区县", "主要区县条数", "有效区县条数", "主要区县占比",
          "相对全库倍数", "地理后缀", "最小PMI", "左熵", "右熵", "左边界率", "右边界率")
# 仅用通用形式特征。切分前不移除地名、拼接标点两侧文字或载入分词词库。
RUN = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]+")
SUFFIXES = sorted(set("""山 峰 岭 沟 寺 湖 寨 谷 村 镇 河 江 坪 塘 溪 海子 峡 滩 海 坝 桥 林 岩 坡 泉 洞 岛
潭 台 崖 顶 关 瀑 湾 口 坎 梁 营 井 寺 庙 城 塔 寺庙 峡谷 雪山 公园 古道 栈道 草原 垭口 瀑布
营地 景区 遗址 森林 牧场 冰川 湿地 观景台 草甸 水库 林场 古镇 古城 达坂 冰瀑 山脊 山口 山庄
大桥 水库 公路 寺院 遗址 村寨 寺庙 古寨 石林 槽 凼 寺庙 石 塆 岗 堂 庵 庄 措 错 堰""".split()), key=lambda s:(-len(s),s))
# 只过滤活动、方位描述及通用词，不以用户举例的地名或旧分析结果作为正例。
GENERIC = set(SUFFIXES) | set("""上山 下山 爬山 登山 翻山 转山 环山 山顶 后山 前山 山脚 深山 半山 进山 出山
雪线 起点 终点 沿途 途中 废弃 线路 高山 山峰 大山 最高峰 雪峰 森林公园 市区 城区 登顶 大环 小环
汽车 露营地 风景区 保护区 自然保护区 游客中心 游客服务中心 大峡谷 观景平台 打卡点 垃圾点 垭口 观景
往返 公交 反穿 交通 水源 民宿 宾馆 客栈 酒店 住宿 古村 徒步线 驴友 铁路 隧道 车站 平台 断崖 村口
停车场 停车点 高海拔 环湖 徒步穿越 无人区 地铁 地铁站 公交站 营地 大本营 南线 北线 东线 西线
公里 全程 周末 一日 两日 半日 五一 春节 国庆 秋季 春季 夏季 冬季 一线 环湖 亲子 入门 传统
上行 下行 逆时针 顺时针 上下 正穿 经典 休闲 户外 单日 雪景 徒步道 半山腰 山门 溯溪 步道 大转山
小转山 草地 大海子 小海子 路口 岔路口 卡子 大雪山 长线 短线 交界 电站 山上 营盘 环线 全线 出发
营地 水电站 景点 环绕 南坡 北坡 爬坡 大门 到达 记录 自然 小路 村庄 森林防火 森林防火道 高速
原路 路线图 路书 索道 登山口 森林公园景区 入口 出口 环穿 穿越线 入山口 山腰 徒友 村委会""".split())
NOISE = re.compile(r"徒步|步行|骑行|自驾|驾车|穿越|环线|环形|轨迹|路线|登顶|往返|反穿|折返|合并|"
                   r"重装|轻装|攀登|一日游|两日游|计划|打卡|探路|打探|拉练|行程|第[一二三四五六七八九十]天|"
                   r"跑步|马拉松|越野|顺时针|逆时针|自制|记录|公里|千米|小时|海拔|导航|领队|探险|俱乐部|"
                   r"微信|电话|联系|户外|周末|攻略|难度|视频|下载|上传|摄影|航拍|团队|公交|实走|实测")


def load_batch(src):
    if any(p.is_symlink() for p in (src,*src.parents,src/"json",src/"progress.json")):
        raise ValueError("请使用实际批次路径")
    progress = json.loads((src/"progress.json").read_text(encoding="utf8"))
    files = sorted((src/"json").glob("*.json"))
    if progress["status"]!="已完成" or len(files)!=len(progress["pages"]):
        raise ValueError("批次或文件清单不完整")
    unique = {}
    count = 0
    for file,ref in zip(files,progress["pages"]):
        if file.is_symlink() or file.name!=f"{ref['page']:04}.json":
            raise ValueError("页码或文件路径有误")
        pg = json.loads(file.read_text(encoding="utf8"))
        rows = pg["rows"]
        ids = [r["key"] for r in rows]
        if not all(ids) or not (pg["batch"]==progress["batch"]==src.name and pg["page"]==ref["page"]
             and len(rows)==ref["count"] and ref["fingerprint"]==pg["fingerprint"]==
             hashlib.sha256(",".join(sorted(ids)).encode()).hexdigest()):
            raise ValueError("页指纹或进度不匹配")
        for row in rows:
            count += 1
            unique.setdefault(row["key"], ((row["title"] or "").strip(),row["city"],row["district"]))
    if count!=progress["records"]:
        raise ValueError("记录数不符")
    return list(unique.values())


def entropy(counter):
    total=sum(counter.values())
    return sum(-n/total*math.log2(n/total) for n in counter.values())


def boundary(ctx):
    # 标题开头、结尾和非汉字边界统记为 #。边界是独立证据，不视为黏连。
    n=sum(ctx.values())
    fixed=max((v for k,v in ctx.items() if k!="#"),default=0)/n
    edge=ctx["#"]/n
    h=entropy(ctx)
    return fixed<0.8 and (edge>=0.2 or h>=0.65), h, edge


def discover(rows):
    # 字符统计按不同原始标题计，轨迹数与地域条件按去重后的轨迹计。
    docs=defaultdict(list)
    geo=Counter()
    labels=set()
    for idx,(title,city,district) in enumerate(rows):
        if title:
            docs[title].append(idx)
        if city and district and "未知" not in (city,district):
            geo[city,district]+=1
        labels.update(k for k in (city,district) if k)
    valid=sum(geo.values())
    freq=Counter()
    df=Counter()
    parsed={}
    for title in docs:
        parts=tuple(RUN.findall(unicodedata.normalize("NFKC",title)))
        parsed[title]=parts
        seen=set()
        for run in parts:
            for i in range(len(run)):
                for j in range(i+1,min(i+8,len(run))+1):
                    word=run[i:j]
                    freq[word]+=1
                    seen.add(word)
        df.update(seen)
    chars=sum(f for w,f in freq.items() if len(w)==1)
    candidates={}
    for w,support in df.items():
        if len(w)<2 or support<(5 if len(w)==2 else 3):
            continue
        if w in labels or w in GENERIC or NOISE.search(w):
            continue
        if w[-1] in "市县区州" and w[:-1] in labels:
            continue
        pmi=min(math.log2(freq[w]*chars/(freq[w[:i]]*freq[w[i:]])) for i in range(1,len(w)))
        if pmi>=1.5:
            candidates[w]=pmi
    left,right=defaultdict(Counter),defaultdict(Counter)
    titles=defaultdict(set)
    for title,parts in parsed.items():
        for part in parts:
            for i in range(len(part)):
                for j in range(i+2,min(i+8,len(part))+1):
                    w=part[i:j]
                    if w not in candidates:
                        continue
                    left[w][part[i-1] if i else "#"]+=1
                    right[w][part[j] if j<len(part) else "#"]+=1
                    titles[w].add(title)
    out=[]
    matched={}
    for w,pmi in candidates.items():
        l_ok,lh,le=boundary(left[w])
        r_ok,rh,ri=boundary(right[w])
        if not (l_ok and r_ok):
            continue
        forms=len({parsed[t] for t in titles[w]})
        if forms<2:
            continue
        ids={idx for t in titles[w] for idx in docs[t]}
        regions=Counter(rows[idx][1:] for idx in ids if rows[idx][1:] in geo)
        if not regions:
            continue
        main,hits=min(regions.items(),key=lambda x:(-x[1],x[0]))
        labeled=sum(regions.values())
        ratio=hits/labeled
        lift=ratio/(geo[main]/valid)
        suffix=next((s for s in SUFFIXES if len(w)>=3 and w.endswith(s)),"")
        clustered=hits>=3 and ratio>=0.55 and lift>=2 and labeled>=len(ids)/2
        if not clustered and not suffix:
            continue
        if len(w)==2 and (hits<4 or pmi<3):
            continue
        priority=(df[w]>=5 and forms>=3 and pmi>=3 and clustered and hits>=4 and ratio>=0.6
                  and (suffix or min(lh,rh)>=1 or le+ri>=0.5))
        evidence="地域与后缀" if clustered and suffix else "地域" if clustered else "后缀"
        out.append((w,"优先核验" if priority else "扩展核验",evidence,len(ids),df[w],forms,*main,
                    hits,labeled,f"{ratio:.2%}",round(lift,2),suffix,round(pmi,3),round(lh,3),
                    round(rh,3),f"{le:.2%}",f"{ri:.2%}"))
        matched[w]=ids
    out.sort(key=lambda r:(r[1]!="优先核验",-r[3],r[0]))
    print("去重轨迹、不同标题、有效地域",len(rows),len(docs),valid)
    print("候选、分级及证据",len(out),Counter(r[1] for r in out),Counter(r[2] for r in out))
    for label,subset in [("全部",out),("优先",[r for r in out if r[1]=="优先核验"])]:
        hits=Counter(i for r in subset for i in matched[r[0]])
        print(label,"覆盖轨迹、多命中轨迹、覆盖标题",len(hits),sum(c>1 for c in hits.values()),len({rows[i][0] for i in hits}))
    return out


def save(out,src,results):
    if out.suffix!=".csv" or out.is_symlink() or src.resolve() in out.resolve().parents:
        raise ValueError("请指定采集目录外的 CSV 文件")
    if out.exists():
        with out.open(encoding="utf-8-sig") as f:
            if next(csv.reader(f),[])!=list(FIELDS):
                raise ValueError("已有其他文件，拒绝覆盖")
    with out.open("w",encoding="utf-8-sig",newline="") as f:
        writer=csv.writer(f)
        writer.writerow(FIELDS)
        writer.writerows((i,*r) for i,r in enumerate(results,1))
    print("候选表 SHA256",hashlib.sha256(out.read_bytes()).hexdigest())


if __name__=="__main__":
    src=Path(sys.argv[1]) if len(sys.argv)>1 else BATCH
    out=Path(sys.argv[2]) if len(sys.argv)>2 else OUTPUT
    save(out,src,discover(load_batch(src)))
