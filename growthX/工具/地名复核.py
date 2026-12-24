"""独立复核地名候选。运行 rtk python3 -B growthX/工具/地名复核.py 词1 词2 …
核验词只在五轮重新发现结束后进入原文比对和报告展示，候选表不回写。
"""
from pathlib import Path
import csv, collections, hashlib, sys, json, io, contextlib, html, unicodedata
import 地名发现 as model

src=model.BATCH
output=Path(__file__).with_name("四川地名发现.html")
if model.OUTPUT.is_symlink() or output.is_symlink():
    raise ValueError("请使用普通文件")
if output.exists() and not output.read_text(encoding="utf8").startswith("<!doctype html><!--地名发现-->"):
    raise ValueError("输出文件已存在，请先核查")
blob=model.OUTPUT.read_bytes()
filehash=hashlib.sha256(blob).hexdigest()
table=list(csv.reader(io.StringIO(blob.decode('utf-8-sig'))))
assert table[0]==list(model.FIELDS)
table_header=table[0]
table=table[1:]
index={r[1]:r for r in table}
rows=model.load_batch(src)
assert len(table)==len(index)
# 骨架相同的标题整组剔除，避免改日期、标点或数字的同类模板泄漏到另一折。
def group(title):
    form="|".join(model.RUN.findall(unicodedata.normalize("NFKC",title)))
    return int.from_bytes(hashlib.sha256(form.encode()).digest()[:8],"big")%5
folds=[group(r[0]) for r in rows]
stability=collections.Counter()
kept=[]
with contextlib.redirect_stdout(io.StringIO()):
    check=model.discover(rows)
    assert [[str(i),*map(str,r)] for i,r in enumerate(check,1)]==table
    for fold in range(5):
        train=[row for row,f in zip(rows,folds) if f!=fold]
        result=model.discover(train)
        stability.update(r[0] for r in result)
        kept.append((len(train),len(result)))
# 按直接包含方式逐个词回查所有标题。命中同一条记录多次也只计一次。
covered=set()
maincovered=set()
matched=collections.Counter()
for w,r in index.items():
    found=[i for i,(t,c,d) in enumerate(rows) if w in t]
    assert len(found)==int(r[4]) and len({rows[i][0] for i in found})==int(r[5]),w
    assert sum(rows[i][1:]==tuple(r[7:9]) for i in found)==int(r[9]),w
    matched.update(found)
    covered.update(found)
    if r[2]=="优先核验":
        maincovered.update(found)
    r.append(stability[w])
assert hashlib.sha256(model.OUTPUT.read_bytes()).hexdigest()==filehash
def counts(subset):
    return dict(sorted(collections.Counter(r[-1] for r in subset).items()))
main=[r for r in table if r[2]=="优先核验"]
print("原表",filehash,"复跑",kept,"稳定性",counts(table),"优先",counts(main))
print("覆盖",len(covered),len(maincovered),sum(n>1 for n in matched.values()))
targets=list(dict.fromkeys(sys.argv[1:]))
for w in targets:
    links=collections.Counter((c,d) for t,c,d in rows if w in t)
    print(w,links,index.get(w))

def esc(x):
    return html.escape(str(x))


def card(w):
    sub=collections.Counter((c or "未知",d or "未知") for t,c,d in rows if w in t)
    r=index.get(w)
    if not r:
        return f'<article><h3>{esc(w)}</h3><p>本轮未作为完整词入选。</p></article>'
    parts=" · ".join(f"{esc(d)} {k}" for (_,d),k in sub.most_common(3))
    if len(sub)>3:
        parts+=f" · 其余 {sum(k for _,k in sub.most_common()[3:])}"
    return f"""<article><div class="over"><h3>{esc(w)}</h3><span>{r[-1]}/5 轮复现</span></div>
    <b>{r[4]} <small>条轨迹</small></b>
    <p>{r[5]} 个不同标题，{r[6]} 个中文骨架</p><p>{parts}</p>
    <div class="meter"><i style="width:{r[11]}"></i></div>
    <p>{esc(r[8])}占 {r[11]}　·　{r[3]}支持</p></article>"""


intro="""<!doctype html><!--地名发现--><html lang="zh-CN"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>四川地名发现 · growthX</title>
<style>
*{box-sizing:border-box}body{font:15px/1.65 system-ui,"PingFang SC",sans-serif;margin:0;background:#f4f5ef;color:#153a32;font-variant-numeric:tabular-nums}
main{max-width:1170px;width:94%;margin:26px auto 56px}header,section,article{border-radius:16px}
header{background:#123e33;color:white;padding:clamp(22px,3vw,40px)}
h1,h2,h3,p{margin:0}h1{font-size:clamp(26px,4vw,40px);margin:11px 0 6px}h2{font-size:23px}h3{font-size:22px}
header p{color:#dbe9e2}header small{color:#c4eabb;letter-spacing:.09em;font-weight:600}
.stats,.cards{display:grid;gap:16px}.stats{grid-template-columns:repeat(4,1fr);padding-top:14px;margin-top:22px;border-top:1px solid #ffffff4a}
b{display:block;font-size:30px;font-weight:680}.stats span{color:#dbe9e2}
.cards{grid-template-columns:repeat(auto-fit,minmax(265px,1fr));margin:16px 0}
section,article{background:white;padding:clamp(16px,2vw,25px);border:1px solid #dee6df}section{margin-top:16px}
.over{display:flex;align-items:center;justify-content:space-between;gap:12px}.over span{background:#e5f3e9;color:#135e47;padding:3px 9px;border-radius:6px;font-size:12px}
article b{margin:10px 0 2px}b small{font-size:14px;font-weight:450}
article p,section p,footer{font-size:14px;color:#526760;margin-top:5px}.meter{height:6px;background:#e1e9e4;border-radius:5px;margin:13px 0 8px}
.meter i{background:#208468;height:100%;display:block;border-radius:5px}
aside{border-left:3px solid #b46a39;padding:10px 14px;background:#fff3e6;color:#713f20;font-size:14px}
.filters{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:16px 0 10px}
button,select,input{font:inherit;color:inherit;font-size:14px}button,select{cursor:pointer}
select,input,.filters button{border:1px solid #c7d8d0;border-radius:7px;padding:7px 10px;background:white}
input{min-width:185px;flex:1}.filters button{background:#123e33;color:white}
#qty{font-size:13px;color:#106b51;margin-bottom:8px}
.scroll{overflow:auto;max-height:63vh;border:1px solid #dee6df;border-radius:8px}
table{width:100%;border-collapse:separate;border-spacing:0;font-size:13px;white-space:nowrap;text-align:right}
td,th{border-bottom:1px solid #dee6df;padding:9px 10px}th{position:sticky;top:0;background:#edf4ed;z-index:1}
td:first-child,th:first-child{text-align:left;position:sticky;left:0;font-weight:660;background:#f4f9f3}th:first-child{z-index:2;background:#e3f1e7}
th button{background:none;font-weight:600;font-size:13px;border:0;padding:0}th[aria-sort=descending] button:after{content:" ↓"}th[aria-sort=ascending] button:after{content:" ↑"}
tr:hover td{background:#faf2df}summary{cursor:pointer;font-weight:650}li{margin-bottom:7px}footer{margin:12px 4px;overflow-wrap:anywhere}
@media(max-width:700px){.stats{grid-template-columns:repeat(2,1fr)}main{margin-top:12px}.filters input{flex-basis:100%}}
</style></head><body><main>"""
confirmed=sum(w in index for w in targets)
stable=sum(r[-1]==5 for r in table)
stable_main=sum(r[-1]==5 for r in main)
both=sum(r[-1]==5 and r[3]=="地域与后缀" for r in main)
parts=[intro,f"""<header><small>growthX　/　旅行目的地研究　　四川 · 第一阶段</small>
<h1>从轨迹标题里发现地名线索</h1>
<p>未加载地名词典或分词模型。候选表固定后才核对指定词，共有 {confirmed} / {len(targets)} 个完整入选。</p>
<div class="stats"><div><b>{len(rows):,}</b><span>去重后轨迹</span></div><div><b>{len(table):,}</b><span>不同候选词</span></div>
<div><b>{len(main):,}</b><span>优先核验词</span></div><div><b>{stable_main:,}</b><span>优先词中五轮均复现</span></div></div></header>
<div class="cards">{''.join(card(w) for w in targets)}</div>
<aside>一个地点可能对应多个词，一条路线也可能出现多个地点。五轮复现衡量抽样稳定性，不能证明识别正确。主要区县是最常出现的列表标签，仍需核实实际位置。</aside>
<section><h2>候选词明细</h2><p>共覆盖 {len(covered):,} 条轨迹（{len(covered)/len(rows):.1%}）。{sum(n>1 for n in matched.values()):,} 条命中多个词，包括相互嵌套的词。点击表头排序，可按地名或地区搜索。</p>
<div class="filters">
<input id="kw" type="search" aria-label="搜索候选词或主要地区" placeholder="输入候选词、市州或区县">
<select id="tier" aria-label="按层级筛选"><option value="">全部层级</option><option>优先核验</option><option>扩展核验</option></select>
<select id="proof" aria-label="按证据筛选"><option value="">全部证据</option><option>地域与后缀</option><option>地域</option><option>后缀</option></select>
<select id="rep" aria-label="按复现次数筛选"><option value="0">全部复现次数</option><option value="5">五轮都出现</option><option value="4">至少四轮</option></select>
<button id="clear">重置</button></div><div id="qty" role="status"></div>
<div class="scroll"><table><thead><tr></tr></thead><tbody></tbody></table></div>
<p>默认先按核验层级，再按轨迹条数。区县占比以有完整市州与区县标签的命中轨迹为分母。横向滚动查看更多指标。</p></section>
<section><h2>怎样解读这份名单</h2>
<p>完整名单中 {stable:,} 词五轮均出现。其中 {stable_main:,} 个优先词五轮都出现，{both:,} 个还同时满足地域与后缀条件。建议先抽查双条件词，同时保留无后缀的高集中度地名。</p>
<p>“爱心”可能是路线形状，“亚丁大”可能是截断片段，“成都龙泉山”可能带有行政区前缀。低频地点、长名称、分布在多个区县的短词会漏检。命中数仅表示标题提及，不能推断到访人数。</p>
</section><section><details><summary>发现规则与独立复核</summary>
<ol><li>按首次出现的轨迹标识去重，在 {len(set(r[0] for r in rows)):,} 个不同原始标题内枚举连续 2 至 8 个汉字，不跨越数字与分隔符。中文骨架按各个连续汉字段组成的序列去重。</li>
<li>至少 3 个不同标题和 2 种骨架。两字词至少 5 个标题。剔除通用活动词及完全等于地区标签的词。城市和区县作排除或统计依据，不能主动产生候选。</li>
<li>所有切分的最小 PMI 至少 1.5。两侧分别要求固定相邻汉字占比小于 80%，并且边界占比至少 20% 或信息熵至少 0.65 比特。字串凝聚度使用相邻片段频次和总汉字数估算。</li>
<li>至少具备一条证据。地理后缀要求词长至少 3 字。地域条件要求至少半数轨迹有有效标签，主要区县至少 3 条、占比至少 55%，且至少为区县全库基准占比的两倍。两字词另要求至少 4 条在主区县，最小 PMI 至少 3。</li>
<li>优先核验要求至少 5 个标题、3 种骨架、最小 PMI 至少 3、地域条件成立，主要区县至少 4 条、占比至少 60%，且满足地理后缀、左右熵均至少 1、两侧边界率之和至少 50% 三者之一。</li>
<li>按中文骨架哈希分成五组，每轮剔除一组，保留 {min(a for a,b in kept):,} 至 {max(a for a,b in kept):,} 条，重新从零生成候选。复现计算完整词是否再次入选，不要求层级相同。这五轮样本相互重叠。</li>
<li>用原始标题包含匹配独立复查每个候选的轨迹数、不同标题数和主要区县条数。没有人工标注的测试集，尚不能估算总体精确率和召回率。</li></ol>
</details></section><footer>四川 · 全部活动 · 综合排名　/　批次 {esc(src.name)}<br>候选 CSV 校验值　{filehash}</footer>"""]

def info(obj):
    return json.dumps(obj,ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')
parts.append('<script>const rows='+info(table)+';\nconst columns='+info(table_header+["复现轮数"])+';\n')
parts.append("""const el=id=>document.getElementById(id);
const indices=[1,2,4,5,7,8,9,11,19,3,6,10,12,13,14,15,16,17,18,0];
const body=document.querySelector('tbody'),header=document.querySelector('thead tr');
let col=0,sign=1;
function render(){
  const query=el('kw').value.trim(),level=el('tier').value,kind=el('proof').value;
  const sub=rows.filter(r=>(!query||r[1].includes(query)||(r[7]+r[8]).includes(query))&&
      (!level||level===r[2])&&(!kind||kind===r[3])&&r[19]>=Number(el('rep').value));
  const numeric=![1,2,3,7,8,13].includes(col);
  sub.sort((x,y)=>sign*(numeric?parseFloat(x[col])-parseFloat(y[col]):x[col].localeCompare(y[col],'zh-CN'))||x[0]-y[0]);
  for(const th of header.children)th.removeAttribute('aria-sort');
  header.children[indices.indexOf(col)].setAttribute('aria-sort',sign>0?'ascending':'descending');
  el('qty').textContent='显示 '+sub.length+' / '+rows.length+' 个候选词';
  const frag=document.createDocumentFragment();
  for(const row of sub){
    const tr=document.createElement('tr');
    for(const i of indices)tr.insertCell().textContent=row[i]||'—';
    frag.append(tr);
  }
  body.replaceChildren(frag);
  document.querySelector('.scroll').scrollTop=0;
}
for(const i of indices){
  const th=document.createElement('th'),btn=document.createElement('button');
  btn.textContent=columns[i];
  btn.onclick=()=>{sign=i===col?-sign:-1;col=i;render()};
  th.append(btn);header.append(th);
}
for(const k of ['kw','tier','proof','rep'])el(k).oninput=render;
el('clear').onclick=()=>{
  el('kw').value='';
  for(const k of ['tier','proof','rep'])el(k).selectedIndex=0;
  col=0;sign=1;render();
};
render();
</script></main></body></html>""")
output.write_text(''.join(parts),encoding="utf8")
print('核验报告已生成',output.name)
