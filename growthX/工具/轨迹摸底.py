# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["duckdb==2.0.1", "jieba==0.42.1", "setuptools==80.10.2"]
# ///
"""四川综合排名首轮摸底。在仓库根目录执行 rtk uv run --offline --no-project growthX/工具/轨迹摸底.py
可附加一个本地批次路径和一个新报告路径。仅分析含稳定标识的四川完整批次。
"""
import sys, hashlib, html, tempfile, logging, warnings
import duckdb, json, pathlib, re, collections
warnings.filterwarnings("ignore", message="pkg_resources is deprecated.*")
import jieba
P = pathlib.Path
src = P(sys.argv[1]) if len(sys.argv)>1 else P('growthX-data/两步路/四川省/全部/综合排名/20261223_214715_939')
out = P(sys.argv[2]) if len(sys.argv)>2 else P(__file__).with_name("四川轨迹摸底.html")
if out.suffix != ".html" or out.is_symlink() or out.resolve().is_relative_to(src.resolve()):
    raise ValueError("报告须写在采集目录外，使用 .html 文件名")
if out.exists() and not out.read_text().startswith("<!doctype html><!--四川轨迹摸底-->"):
    raise ValueError("输出位置已有其他文件")
if any(d.is_symlink() for d in [src,*src.parents,src/"json",src/"progress.json"]):
    raise ValueError("请指定实际批次目录")
progress=json.loads((src/"progress.json").read_text())
files=sorted((src/"json").glob("*.json"))
if progress["status"]!="已完成" or len(files)!=len(progress["pages"]) or not files or any(f.is_symlink() for f in files):
    raise ValueError("批次尚未完成或文件清单不匹配")
db=duckdb.connect(':memory:',config={'threads':4,'autoinstall_known_extensions':False,'autoload_known_extensions':False})
db.execute("LOAD json")
def q(sql, params=None):
    return db.execute(sql,params or []).fetchall()
q("""CREATE TABLE pg AS SELECT * FROM read_json_auto(?,filename=true,union_by_name=true,maximum_sample_files=1000, sample_size=-1)""",[str(src/'json'/'*.json')])
# 用已读入的键复算页指纹，避免再次读取文件。指纹校验覆盖键集合，字段另行核查。
pages=q("""select page,filename,fingerprint,list_transform(rows,lambda t:t.key),
 list_transform(rows,lambda t:t.position),sample,batch from pg order by page""")
for i,(n,fn,fp,ids,slots,sample,batch) in enumerate(pages,1):
    ref=progress['pages'][i-1]
    if not (P(fn).name==f"{n:04}.json" and n==ref['page']==i and sample=='四川 · 全部类型 · 全部长度 · 综合排名'
        and batch==src.name==progress["batch"] and len(ids)==ref["count"] and 0<len(ids)<=10 and all(ids)
        and slots==list(range(1,len(ids)+1))
        and hashlib.sha256(','.join(sorted(ids)).encode()).hexdigest()==fp==ref['fingerprint']):
        raise ValueError(f"第 {i} 页与断点或数据口径不一致")
q("""CREATE TABLE raw AS SELECT (page-1)*10+t.position AS pos, page, t.key AS id,t.position AS slot,nullif(trim(t.activity),'') act, t.official AS official,nullif(trim(t.title),'') title, nullif(trim(t.city),'') city,nullif(trim(t.district),'') district,t.distanceKm AS km, t.displayedDate rawdate, try_cast(t.date as date) dt,t.likes as likes,t.downloads as dl,t.favorites AS fav FROM pg, unnest(pg.rows) u(t)""")
q("""create table tracks as select * from raw qualify id is null or row_number() over (partition by id order by pos)=1""")
cities="成都 自贡 攀枝花 泸州 德阳 绵阳 广元 遂宁 内江 乐山 南充 眉山 宜宾 广安 达州 雅安 巴中 资阳 阿坝 甘孜 凉山".split()
q("create table sc(city varchar primary key)")
db.executemany("insert into sc values (?)",[(n,) for n in cities])
q("create view local_tr as select tracks.* from tracks join sc using(city)")
q("""create view ranks as select *, rank() over(order by pos) rp, 
rank() over(order by dl)+(count(*) over(partition by dl)-1)/2.0 rd,
rank() over(order by likes)+(count(*) over(partition by likes)-1)/2.0 rl,
rank() over(order by fav)+(count(*) over(partition by fav)-1)/2.0 rf from tracks""")

def one(sql):
    return q(sql)[0]
N,keys,titles,ncity,ndist,na,nodate,baddate,all_dl,all_fav,all_like=one("""
select count(*),count(id),count(distinct title),count(distinct city),count(district),count(*)-count(act),
count(*)-count(rawdate),count(rawdate)-count(dt),sum(dl),sum(fav),sum(likes) from tracks""")
total,fullpos,required=one("""select count(*),count(distinct pos),count(*) filter(where title is not null
 and id is not null and km is not null and likes is not null and fav is not null and dl is not null) from raw""")
if not total==progress['records']==fullpos==required or keys!=N:
    raise ValueError("断点条数、位置或关键字段完整性异常，请先核查")
repeat,adjacent,changed=one("""select count(*),count(*) filter(where hi=lo+1),count(*) filter(where k>1)
from (select id,min(page) lo,max(page) hi,count(distinct (title,act,city,district,dt,km,likes,dl,fav,official)) k
from raw group by id having count(*)>1)""")
localN,nc,nd,localDL=one('select count(*),count(distinct city),count(distinct (city,district)),sum(dl) from local_tr')
unknown=one("select count(*) from tracks where city='未知' or city is null")[0]
top3,top3dl=one("select count(*),sum(dl) from local_tr where city in ('成都','甘孜','阿坝')")
top100,top1000,med,over=one("""select sum(dl) filter(where rn<=100),sum(dl) filter(where rn<=1000),median(dl),
 count(*) filter(where dl>=1000) from (select *,row_number() over(order by dl desc,pos) rn from tracks)""")
overlap=one("select count(*) from (select pos from tracks order by dl desc,pos limit 1000) where pos<=1000")[0]
corr=one('select corr(rd,rf),corr(rd,rl),corr(rf,rl),corr(rp,rd),corr(rp,rf),corr(rp,rl),corr(dl,fav),corr(dl,likes),corr(fav,likes),corr(pos,dl),corr(pos,fav),corr(pos,likes) from ranks')
# 目的地样例按地点标签和标题包含匹配，一条路线可命中多个词。
examples=[('彭州','九峰山'),('都江堰','云华山'),('都江堰','青城山'),('龙泉驿','龙泉山'),('小金','四姑娘山'),
          ('松潘','七藏沟'),('康定','贡嘎'),('理塘','格聂'),('泸定','牛背山'),('都江堰','青城后山')]
q("create table terms(district varchar, word varchar)")
db.executemany("insert into terms values (?,?)",examples)
q("""create view example_rows as select *,act='步行' and year(dt) between 2023 and 2025 as recent_walk
 from local_tr join terms using(district) where contains(title,word)""")
examples_table=q("""select word,district,count(*),sum(dl),median(dl),median(fav),max(dl),count(*) filter(where dl>=1000),
 count(*) filter(where recent_walk),median(dl) filter(where recent_walk) from example_rows group by 1,2 order by 5 desc""")
# 先对标题做通用分词，再用地理后缀做候选初筛。词频只按命中标题数计数。
jieba.setLogLevel(logging.ERROR)
docs=collections.Counter()
hits=collections.Counter()
suffix=re.compile(r'(?:山|岭|峰|沟|寺|湖|寨|谷|村|镇|河|江|坪|塘|溪|海子|峡|滩|海|坝|桥|林|岩|坡|泉|洞|公园|古道|草原|垭口|雪山|瀑布|营地|景区|遗址|森林|牧场|冰川|湿地|观景台)$')

stop=set("观景台 大转山 大峡谷 森林公园 大海子 分水岭 保护区 风景区 小环山 上山 下山 环山 进山 爬山 登山 雪山 露营地 景区 营地 大雪山".split())
broad=hit=multiple=0
examples_match=collections.Counter()
with tempfile.TemporaryDirectory() as tmp:
    tok=jieba.Tokenizer()
    tok.tmp_dir=tmp
    tok.initialize()
    for title,city,dist in q('select title,city,district from tracks order by pos'):
        words={x for x in tok.cut(title) if re.fullmatch('[一-鿿]{2,}',x)}
        docs.update(words)
        clean=title
        for geo in (city,dist):
            if geo and len(geo)>=2:
                clean=clean.replace(geo,' ')
        broad+=any(suffix.search(part[:i]) for part in re.findall('[一-鿿]{3,}',clean) for i in range(3,len(part)+1))
        pick={w for w in words if len(w)>=3 and w not in {city,dist} and w not in stop and suffix.search(w)}
        hits.update(pick)
        hit+=bool(pick)
        multiple+=len(pick)>1
        for area,w in examples:
            if area==dist and w in words:
                examples_match[w]+=1
def most(counter,n):
    return sorted(counter.items(),key=lambda item:(-item[1],item[0]))[:n]
print('清单与去重',total,repeat,adjacent,changed,N,'地域',localN,nc,nd,top3,top3dl,'下载',all_dl,med,top100,top1000,over,overlap)
print('标题宽筛、分词、多个、词数',broad,hit,multiple,len(hits),examples_match)

# 生成单文件离线报告。只嵌入汇总，原始标题和标识不写入报告。
def pct(x,y=N):
    return f"{x/y:.1%}" if y else "—"
def fmt(x):
    if x is None: return "—"
    if isinstance(x,(int,float)): return f"{x:,.2f}".rstrip('0').rstrip('.')
    return html.escape(str(x))
def table(headers,rows,search='',compact=False):
    h=headers.split()
    head=''.join(f'<th scope="col"><button type="button">{html.escape(s)}</button></th>' for s in h)
    body=''.join('<tr>'+''.join(f'<td>{fmt(v)}</td>' for v in row)+'</tr>' for row in rows)
    tools=f'<label>筛选 <input type="search" placeholder="{search}"></label>' if search else ''
    return f'<div class="data">{tools}<div class="scroll {"limit" if compact else ""}"><table><thead><tr>{head}</tr></thead><tbody>{body}</tbody></table></div></div>'
def bars(values,kind=''):
    top=max(v for _,v in values)
    return '<div class="bars '+kind+'">'+''.join(f'<div><span>{fmt(k)}</span><i><b style="width:{100*v/top:.3f}%"></b></i><strong>{fmt(v)}</strong></div>' for k,v in values)+'</div>'
def pair(head1,item1,head2,item2):
    return f'<div class="pair"><article><h3>{head1}</h3>{item1}</article><article><h3>{head2}</h3>{item2}</article></div>'
def section(id_,label,heading):
    return f'<section id="{id_}"><small>{label}</small><h2>{heading}</h2>'
def note(s):
    return '<p class="note">'+s+'</p>'
def breakdown(col):
    return q(f"""select {col},count(*),sum(dl),median(dl),median(fav),median(km) from tracks
        group by 1 order by 1""")
citydata=q("""select city,count(*),sum(dl),median(dl),median(fav),round(100*count(*) filter(where act='步行')/count(*),1)
 from local_tr group by 1 order by 2 desc,1""")
districtdata=q("""select city,district,count(*),sum(dl),median(dl),median(fav),median(km),count(*) filter(where dl>=1000)
 from local_tr group by 1,2 order by 3 desc,1,2""")
outer=q("""select coalesce(city,'未知'),count(*),sum(dl) from tracks anti join sc using(city)
 group by 1 order by 2 desc,1""")
activities=q("""select coalesce(act,'未标明'),count(*),median(km),sum(dl),median(dl),median(fav)
 from tracks group by 1 order by 2 desc,1""")
byyear=breakdown("year(dt)")
bymonth=breakdown("month(dt)")
kmdata=breakdown("""case when km<5 then '01 · <5' when km<10 then '02 · 5–<10' when km<20 then '03 · 10–<20'
 when km<50 then '04 · 20–<50' when km<100 then '05 · 50–<100' when km<300 then '06 · 100–<300' else '07 · ≥300' end""")
brackets=breakdown("""case when dl<50 then '01 · 0–49' when dl<100 then '02 · 50–99' when dl<300 then '03 · 100–299'
 when dl<1000 then '04 · 300–999' when dl<3000 then '05 · 1000–2999' else '06 · ≥3000' end""")
bands=q("""select (pos-1)//1000 bucket,count(*),median(dl),median(fav),median(likes),sum(dl)
 from tracks group by 1 order by 1""")
quant=[]
for col,label in [('dl','下载'),('fav','收藏'),('likes','点赞'),('km','里程 km')]:
    quant.append((label,*one(f"""select round(avg({col}),2),min({col}),quantile_cont({col},.25),median({col}),
    quantile_cont({col},.75),quantile_cont({col},.9),quantile_cont({col},.99),max({col}),count(*) filter(where {col}=0) from tracks""")))
officials=q("""select case when official then '官方' else '非官方' end,count(*),sum(dl),avg(dl),median(dl),median(fav),median(likes)
 from tracks group by 1 order by 2 desc""")
topic={r[0]:r for r in examples_table}
j,y=topic['九峰山'],topic['云华山']
t23=one('select count(*) from tracks where year(dt) between 2023 and 2025')[0]
outside=N-localN-unknown
title_count=one('select count(*) from (select title from tracks group by title having count(*)>1)')[0]
dateN=N-nodate-baddate
assert sum(r[1] for r in citydata)==sum(r[2] for r in districtdata)==localN
for items in [activities,kmdata,brackets,byyear,bymonth,bands,officials]:
    assert sum(r[1] for r in items)==N

style="""<style>
:root{--ink:#153a33;--leaf:#14694f;--line:#d6dfd9;--muted:#526963;--rust:#a74721}
*{box-sizing:border-box}body{margin:0;background:#f5f6f0;color:var(--ink);font:15px/1.7 system-ui,"PingFang SC",sans-serif;font-variant-numeric:tabular-nums}
main{width:min(1100px,94%);margin:auto;padding:36px 0 70px}
header{background:#103e34;color:#fff;padding:clamp(22px,4vw,50px);border-radius:20px}
header p{color:#d0e5d6;max-width:780px}header small{color:#c0e9b9}
h1,h2,h3,p{margin:0}h1,h2{line-height:1.3;letter-spacing:-.025em}h1{font-size:clamp(28px,5vw,46px);margin:16px 0}h2{margin:6px 0 12px;font-size:clamp(23px,3vw,32px)}h3{font-size:16px;margin:0 0 12px}small{font-weight:650;letter-spacing:.09em;color:var(--leaf)}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);margin-top:24px;border-top:1px solid #ffffff4a;padding-top:18px;gap:14px}.kpis b{font-size:clamp(23px,3vw,33px);display:block}.kpis span{color:#d1e9df;font-size:13px}
nav{display:flex;gap:6px 20px;flex-wrap:wrap;margin:14px 0;padding:4px 8px}a{color:var(--leaf);font-weight:650;text-decoration:none}a:hover{text-decoration:underline}
section{background:white;border:1px solid var(--line);padding:clamp(16px,3vw,32px);margin-bottom:18px;border-radius:16px}
p{color:var(--muted);margin:8px 0;max-width:920px}strong{color:var(--ink)}
.pair{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin:18px 0}
article{background:#f5f8f4;border-radius:12px;padding:18px;min-width:0}
.bars>div{display:grid;grid-template-columns:6em 1fr 4.6em;align-items:center;gap:10px;margin:8px 0;font-size:13px}.bars strong{text-align:right}.bars i,.bars b{height:11px;display:block;border-radius:3px;background:#dfe8e2}.bars b{background:#21785c}.amber b{background:#bf6236}
.note{background:#fff5e9;border-left:3px solid #c36a3e;padding:10px 15px;color:#6b412d;max-width:none;margin:15px 0}
.data{margin:14px 0 6px}label{display:flex;gap:10px;align-items:center;font-size:13px;margin-bottom:8px}input{border:1px solid #a9c0b7;background:white;border-radius:7px;padding:8px 10px;color:var(--ink);min-width:180px}
.scroll{overflow:auto;border:1px solid var(--line);border-radius:9px}.limit{max-height:450px}
table{border-collapse:separate;border-spacing:0;width:100%;font-size:13px;white-space:nowrap;text-align:right}
td,th{padding:8px 11px;border-bottom:1px solid #e4ece7}th{position:sticky;top:0;background:#eaf2ed}th:first-child,td:first-child{text-align:left}
button{font:inherit;font-weight:650;color:var(--ink);border:0;padding:0;background:none;cursor:pointer}button:hover{color:var(--rust)}th[aria-sort="ascending"] button:after{content:" ↑"}th[aria-sort="descending"] button:after{content:" ↓"}tr:hover td{background:#f6f9e9}
summary{cursor:pointer;color:var(--leaf);font-weight:600;padding:10px 0}details{margin-top:10px;border-top:1px solid var(--line)}
footer{color:var(--muted);font-size:13px;padding:0 10px}
@media(max-width:760px){.pair{grid-template-columns:1fr}.kpis{grid-template-columns:repeat(2,1fr)}main{padding-top:12px}.bars>div{grid-template-columns:5.2em 1fr 4em;gap:6px}article{padding:12px}}
@media print{nav,label{display:none}body{background:white;font-size:11pt}header{background:white;color:var(--ink)}header p,.kpis span,header small{color:var(--ink)}.scroll{max-height:none;overflow:visible}td,th{font-size:8pt;padding:3px}tr,article{break-inside:avoid}}
</style>"""
chart_names=[('九峰山 · 彭州',j),('云华山 · 都江堰',y)]
data_header='区间 轨迹数 下载合计 下载中位数 收藏中位数 里程中位数'
def region_table(rows):
    return table("市州 区县 轨迹数 下载合计 下载中位数 收藏中位数 里程中位数 千次下载轨迹",rows,'输入市州或区县',True)
a=[f"""<!doctype html><!--四川轨迹摸底--><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>四川轨迹样本研究 · growthX</title>{style}</head><body><main>
<header><small>growthX　/　自驾旅行研究　　01</small>
<h1>四川户外轨迹，哪些地点值得深挖？</h1>
<p>两步路 · 四川列表 · 全部活动 · 综合排名　/　采集批次 {html.escape(src.name)}<br>
用平台累计下载、收藏和标题线索筛选研究对象。每条轨迹对应一条发布记录，无法换算成游客人数。</p>
<div class="kpis"><div><b>{total:,}</b><span>原始记录</span></div><div><b>{N:,}</b><span>按标识去重</span></div>
<div><b>{nd}</b><span>四川市州下的区县标签</span></div><div><b>{fmt(med)}</b><span>每条轨迹下载中位数</span></div></div></header>
<nav><a href="#case">地名对照</a><a href="#geo">市州与区县</a><a href="#rank">下载与排名</a><a href="#activity">活动与里程</a><a href="#time">年月分布</a><a href="#terms">标题词频</a><a href="#quality">数据核验</a></nav>"""]
add=a.append
add(section('case','01　/　地名对照','两座山的轨迹条数接近，下载表现相差多少？'))
add(f'<p>按平台区县标签和标题原文匹配。彭州九峰山有 {j[2]} 条，都江堰云华山有 {y[2]} 条。前者下载中位数是后者的 <strong>{j[4]/y[4]:.1f} 倍</strong>，下载达到千次的轨迹分别有 {j[7]} 条和 {y[7]} 条。</p>')
add(pair('匹配的轨迹条数',bars([(w,r[2]) for w,r in chart_names]),'单条轨迹下载中位数',bars([(w,r[4]) for w,r in chart_names],'amber')))
add(f'<p>仅比较页面日期在 2023–2025 年、类型为步行的轨迹，九峰山 {j[8]} 条，下载中位数 {fmt(j[9])}。云华山 {y[8]} 条，中位数 {fmt(y[9])}。年份范围和活动相同，差距仍在。路线难度、曝光、替代路线数量等因素尚未控制。</p>')
add(table('标题包含 区县 轨迹数 下载合计 下载中位数 收藏中位数 单条最高下载 千次下载轨迹 步行子样本 子样本下载中位数',examples_table))
add(note('表中地名是选取的对照案例，末两列限 2023–2025 年的步行轨迹。地名可能是起点、途经点或终点，同一标题可命中多个词，各行不宜相加。点击表头可排序。'))
add('</section>')
add(section('geo','02　/　地域覆盖','历史热门样本集中在哪些地方？'))
add(f'<p>与四川市州简称匹配的 <strong>{localN:,}</strong> 条记录，涉及 {nc} 个市州和 {nd} 个市州与区县标签组合。成都、甘孜、阿坝合计 {top3:,} 条，占省内匹配样本 {pct(top3,localN)}，占省内样本下载总量 {pct(top3dl,localDL)}。</p>')
add(pair('市州 · 轨迹条数前八',bars([(r[0],r[1]) for r in citydata[:8]]),'区县 · 下载中位数前八（至少 50 条）',bars([(r[1],r[4]) for r in sorted(districtdata,key=lambda r:-r[4]) if r[2]>=50][:8],'amber')))
add('<h3>区县明细</h3><p>表内里程单位为公里。可输入“成都”“汶川”等筛选，千次下载轨迹指下载量至少 1,000 次的记录数。</p>')
add(region_table(districtdata))
add('<details><summary>全部省内市州统计</summary>'+table('市州 轨迹数 下载合计 下载中位数 收藏中位数 步行占比%',citydata)+'</details>')
add(f'<details><summary>未纳入省内分组的 {N-localN} 条记录</summary><p>未知标签 {unknown} 条，其他市州标签 {outside} 条。列表可能包含跨境路线或地区标注差异，仅凭标签无法区分。其余全样本统计保留这些记录。</p>'+table('平台城市标签 轨迹数 下载合计',outer)+'</details></section>')
add(section('rank','03　/　下载、收藏与排名','综合排名可以代替下载排名吗？'))
add(f'<p>综合排名前 1,000 条只覆盖下载前 1,000 条中的 <strong>{overlap}</strong> 条。用下载量排序时，并列者按原列表顺序处理。对下载感兴趣的选题，应从完整样本中筛选。</p>')
add(f'<p>累计下载共 {all_dl:,} 次，收藏 {all_fav:,} 次，点赞 {all_like:,} 次。下载前 100 条占 {pct(top100,all_dl)}，前 1,000 条占 {pct(top1000,all_dl)}。其中 {over:,} 条下载量至少 1,000 次。头部记录明显拉高了均值。</p>')
add(table('指标 均值 最小 P25 中位数 P75 P90 P99 最大 零值条数',quant))
add('<p>分位数使用连续插值。P90 表示约九成记录不超过该值。里程为平台显示的轨迹长度，含非驾车活动。</p>')
add(pair('按累计下载次数分组 · 轨迹条数',bars([(r[0][5:],r[1]) for r in brackets]),'综合排名每 1,000 个位置 · 下载中位数',bars([(f"{r[0]*100+1}–{(r[0]+1)*100}页",r[2]) for r in bands],'amber')))
add('<h3>互动指标相关性</h3>')
add(table('指标组合 秩相关ρ 线性相关r',[(k,f"{corr[i]:.3f}",f"{corr[i+6]:.3f}") for i,k in enumerate(['下载与收藏','下载与点赞','收藏与点赞','列表位置与下载','列表位置与收藏','列表位置与点赞'])]))
add('<p>列表位置从 1 起算，越靠前数值越小。负相关表示靠前的记录通常有更高的互动量。秩相关按并列平均秩计算。相关性不能推出平台的排名公式或因果关系。</p>')
add('<details><summary>下载区间和原始页段明细</summary>'+table(data_header,[(r[0][5:],*r[1:]) for r in brackets])+table('页码 轨迹数 下载中位数 收藏中位数 点赞中位数 下载合计',[(f"{r[0]*100+1}–{(r[0]+1)*100}",*r[1:]) for r in bands])+'</details></section>')
add(section('activity','04　/　活动类型与里程','样本能回答哪些自驾问题？'))
add(f'<p>步行占 {pct(activities[0][1])}，驾车占 {pct(activities[1][1])}。步行轨迹可用于发现户外地点。前往起点的交通方式、驾驶距离和出发城市仍需另行验证。</p>')
add(table('活动类型 轨迹数 占比 里程中位数 下载合计 下载中位数 收藏中位数',[(r[0],r[1],pct(r[1]),*r[2:]) for r in activities]))
add('<p>活动标签照录，少量非标准标签可能来自标题前缀，保留待复核。里程异常值未删除。</p>')
add('<h3>轨迹里程分布</h3>'+table(data_header.replace('区间','公里区间'),[(r[0][5:],*r[1:]) for r in kmdata]))
add('<h3>官方标识分组</h3>'+table('标识 轨迹数 下载合计 下载均值 下载中位数 收藏中位数 点赞中位数',officials))
add(note('官方样本很少，且官方标识与平台推荐曝光并不等价。无法据此判断官方标识带来的下载增量。')+'</section>')
add(section('time','05　/　时间分布','轨迹页面日期集中在哪些年月？'))
add(f'<p>{dateN:,} 条有可用日期，其中 2023–2025 年占 {pct(t23,dateN)}。{baddate} 条为异常日期，{nodate} 条缺失。图表排除不可用日期。年份和月份均按平台页面日期分组，下载量为采集时累计值。历史覆盖不均，不能据此推断各月出游人数或当月新增下载。</p>')
add(pair('年份 · 近十个有记录年份',bars([(r[0],r[1]) for r in byyear if r[0]][-10:]),'月份 · 跨年合并',bars([(str(r[0])+' 月',r[1]) for r in bymonth if r[0]],'amber')))
add('<details><summary>全部年月分组及缺失日期</summary>'+table(data_header.replace('区间','年份'),byyear)+table(data_header.replace('区间','月份'),bymonth)+'</details></section>')
add(section('terms','06　/　标题挖掘','多少标题可以提供地名线索？'))
add(f'<p>剔除本条市州与区县字样后，{broad:,} 条标题（{pct(broad)}）仍有至少三个连续汉字、以山、沟、湖等地理后缀结尾的片段。用 jieba 分词后严格匹配后缀并剔除常见泛词，命中 {hit:,} 条（{pct(hit)}），其中 {multiple:,} 条有多个不同候选词。两套规则分别运行，命中率不代表地名识别准确率。</p>')
add(pair('通用分词 · 命中标题数',bars(most(docs,10)),'地名后缀候选 · 命中标题数',bars(most(hits,10),'amber')))
add(note(f'分词漏识别的实际例子　都江堰有 {y[2]} 条标题包含“云华山”，只有 {examples_match["云华山"]} 条切出了完整的“云华山”。彭州“九峰山”原文命中 {j[2]} 条，完整分词命中 {examples_match["九峰山"]} 条。下一步应结合区县词典、别名与原文匹配，抽样核验。'))
add('<details><summary>更多高频词与候选词</summary><p>每条标题中同一个词只计一次。同名地点、通用词和误切片段尚未人工归并。</p>'+pair('高频词前 80',table('词语 标题数',most(docs,80),'查找词语',True),'出现至少 3 次的地名后缀候选词',table('候选词 标题数',[(k,n) for k,n in most(hits,len(hits)) if n>=3],'查找候选词',True))+'</details></section>')
add(section('quality','07　/　数据核验','样本边界与复核方法'))
add(f'<p>本批次覆盖综合排名第 1 至 {len(pages):,} 页，逐页检查文件名、页码、样本、批次、页内位置和条数，按轨迹标识集合复算指纹并与断点对照。{total:,} 条原始记录的标识、标题、里程和三项互动数均非空。</p>')
add(f'<p>去重时保留同一标识的首次出现。{repeat} 个标识出现多次，{adjacent} 个分布在相邻页，{changed} 个存在核心字段差异。去重后有 {titles:,} 个不同标题，{title_count:,} 个标题对应多条记录。按标题去重会再合并 {N-titles:,} 条，可能误删不同路线。同一路线也可能由不同用户分别发布，轨迹标识不能用来去重游客。</p>')
add(f'<p>去重后，活动缺失 {na} 条，区县缺失 {N-ndist} 条。日期缺失或异常 {N-dateN} 条。地区仅采用平台列表标签，尚未做行政区边界和坐标核实。综合排名截断、采集期间的排名变化和历史累积会影响分布。</p>')
add('</section><footer>growthX　·　四川全类型综合排名样本　/　DuckDB '+duckdb.__version__+'　/　jieba '+jieba.__version__+'　/　所有统计在本地完成</footer>')
add("""</main><script>
for(const group of document.querySelectorAll('.data')){
  const body=group.querySelector('tbody'),input=group.querySelector('input');
  if(input)input.addEventListener('input',()=>{
    for(const row of body.rows)row.hidden=!row.textContent.includes(input.value.trim());
  });
  const buttons=group.querySelectorAll('th button');
  buttons.forEach((b,i)=>b.addEventListener('click',()=>{
    const down=b.parentNode.getAttribute('aria-sort')!=='descending';
    for(const h of buttons)h.parentNode.removeAttribute('aria-sort');
    b.parentNode.setAttribute('aria-sort',down?'descending':'ascending');
    const num=s=>Number(s.replaceAll(',','').replace('%',''));
    const rows=Array.from(body.rows);
    rows.sort((a,c)=>{
      const x=a.cells[i].textContent,y=c.cells[i].textContent;
      if(x==='—'||y==='—')return (x==='—')-(y==='—');
      const diff=num(x)-num(y);
      return (down?-1:1)*(Number.isNaN(diff)?x.localeCompare(y,'zh-CN',{numeric:true}):diff);
    });
    body.append(...rows);
  }));
}
</script></body></html>""")
out.write_text(''.join(a),encoding='utf-8')
print('已生成',out)
