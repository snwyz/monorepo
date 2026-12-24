import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {openBatch, snapshot, waitForList, appendFailure, pageIntervalMs, waitForPageSlot} from '../collection.js';
import {PageMonitor} from '../monitor.js';
import {inspectList} from '../reader.js';

class Folder {
  kind = 'directory';
  files = new Map();
  reads = [];
  writes = [];
  constructor(name){ this.name = name; }
  permission = 'granted';
  async queryPermission(){return this.permission;}
  async requestPermission(){return this.permission='granted';}
  *entries(){ for(const [name, entry] of this.files) yield [name,entry.kind ? entry : {kind:'file'}]; }
  async getDirectoryHandle(name, options){
    if (!this.files.has(name) && options?.create) this.files.set(name,new Folder(name));
    if(!this.files.has(name)) throw new DOMException('未找到文件夹','NotFoundError');
    return this.files.get(name);
  }
  async getFileHandle(name, options) {
    if (!this.files.has(name) && !options?.create) throw new DOMException('未找到文件','NotFoundError');
    let value;
    return {
      getFile: async()=>{
        this.reads.push(name);
        return {text:async()=>this.files.get(name),size:this.files.get(name)?.length};
      },
      createWritable:async()=>({
        write:async s=>{value=s;},
        abort:async()=>{},
        close:async()=>{
          if (name === this.fail) throw Error('磁盘写入中断');
          this.files.set(name,value);
          this.writes.push(name);
        }
      })
    };
  }
}
function view(page=1) {
  return {page,state:'ready',hasNext:true, rows:[{
    title:'<script>测试</script> 13800000000',type:'步行',path:'/track/t-' + page + '.htm',
    official:true, area:'成都 - 龙泉驿', distanceKm:2,displayedDate:'1970-01-02',
    likes:12, downloads:390,favorites:30, author:'禁止导出'
  }]};
}
test('权限仅限当前标签页与脚本，窗口引用均存在',async()=>{
  const file = name=>readFile(new URL('../'+name,import.meta.url),'utf8');
  const manifest=JSON.parse(await file('manifest.json'));
  assert.deepEqual(manifest.permissions,['activeTab','scripting']);
  assert(!manifest.host_permissions);
  const panel=await file('panel.html');
  const ids=new Set([...panel.matchAll(/id="([^"]+)"/g)].map(m=>m[1]));
  for (const m of (await file('panel.js')).matchAll(/el\('([^']+)'\)/g)) assert(ids.has(m[1]),m[1]);
  for (const name of [manifest.background.service_worker,'panel.css','panel.js']) assert((await file(name)).length);
});
test('JSON 保留标题，剔除作者、电话、来源链接，日期异常单独处理',async()=>{
  const data = await snapshot(view(),'批次');
  assert.equal(data.rows[0].date,null);
  assert.equal(data.rows[0].displayedDate,'1970-01-02');
  assert.equal(data.rows[0].district,'龙泉驿');
  assert.match(data.rows[0].title,/测试/);
  assert.doesNotMatch(JSON.stringify(data),/禁止导出|13800000000|\/track\//);
});
test('只写 JSON，页面写入中断后能恢复且不重复计数',async()=>{
  const root=new Folder('growthX-data');
  const batch=await openBatch(root,false);
  const dir=root.files.get('两步路').files.get('四川省').files.get('全部').files.get('综合排名').files.get(batch.progress.batch);
  await batch.save(view());
  dir.files.get('json').fail='0002.json';
  await assert.rejects(batch.save(view(2)),/中断/);
  assert.equal(batch.progress.last,1);
  await batch.pause('手动暂停');
  const resume=await openBatch(root,true);
  assert.equal(resume.progress.last,1);
  assert.equal(await resume.save(view()),false);
  dir.files.get('json').fail=null;
  await resume.save(view(2));
  assert.equal(resume.progress.records,2);
  await assert.rejects(resume.save({...view(),page:3}),/重复/);
  await assert.rejects(resume.save(view(4)),/页码/);
  await resume.finish();
  assert.equal(resume.progress.status,'已完成');
  assert.deepEqual([...dir.files.keys()].sort(),['json','metadata.json','progress.json']);
  assert.deepEqual([...dir.files.get('json').files.keys()],['0001.json','0002.json']);
  dir.files.get('json').files.set('0002.json','残缺');
  await assert.rejects(openBatch(root,true),/不完整/);
});
test('过滤旧页面和加载状态，两次稳定后才允许保存',async()=>{
  const sequence = [view(1),{state:'loading'},{...view(2),extractMs:0.17},{...view(2),extractMs:1.4}];
  const result = await waitForList(()=>sequence.shift(),[2],new AbortController().signal,async()=>{});
  assert.equal(result.page,2);
  assert.equal(sequence.length,0);
});
test('验证码、超时、取消均中断读取',async()=>{
  const signal=new AbortController().signal;
  const instant=async()=>{};
  await assert.rejects(waitForList(()=>({state:'pause',reason:'验证码'}),[1],signal,instant),/验证码/);
  await assert.rejects(waitForList(()=>view(2),[1],signal,instant),/超时/);
  await assert.rejects(waitForList(()=>view(),[1],AbortSignal.abort(),instant),{name:'AbortError'});
});
test('模拟四川列表的加载、字段、翻页与验证状态',async()=>{
  const text = textContent=>({textContent});
  const fields = {trackType:'全部',mileage:'全部',province:'四川',sortType:'综合排名'};
  let clicks=0;
  const next={...text('下一页'),tagName:'A',getClientRects:()=>[{}],getAttribute:()=>'',classList:{contains:()=>false},click:()=>clicks++};
  const cards=Array.from({length:10},(_,i)=>({
    querySelector:key=>({
      '.guiji_name':i===7 ? {...text('成都玉皇山猫头线'),querySelector:()=>null}
        : {...text('【步行】 官方 示例山'),querySelector:()=>({})},
      'a[href*="/track/t-"]':{pathname:'/track/t-'+i+'.htm'},
      'li:nth-child(2):not(:has(.s3,.s4,.s5))':text('乐山 - 峨眉山市'),
      'li:first-child':i===5 ? null : text('记录 2025-01-15'),
      '.s1':i===5 ? null : text('25.87 km'), '.s3':text('赞(0)'),
      '.s4':i===5 ? null : text('下载(10575)'), '.s5':i===5 ? text('收藏(—)') : text('收藏(1323)')
    })[key]
  }));
  const box = {querySelector:()=>text('2'),querySelectorAll:s=>s==='.pages > *'?[text('2'),next]:cards};
  globalThis.location={origin:'https://www.2bulu.com',pathname:'/track/list-----21308-2.htm'};
  globalThis.getComputedStyle=()=>({visibility:'visible'});
  globalThis.document={title:'四川',body:{innerText:''},querySelectorAll:()=>[],
    querySelector:s=>s==='.track_search_result'?box:text(fields[s.slice(1).split(' ')[0]])};
  try {
    const result=await waitForList(()=>inspectList('read'),[2],new AbortController().signal,async()=>{});
    assert.equal(result.rows.length,10);
    assert.equal(result.rows[0].title,'示例山');
    assert.equal(result.rows[0].downloads,10575);
    assert.equal(result.rows[0].displayedDate,'2025-01-15');
    const data=await snapshot(result,'四川');
    assert.equal(data.rows[7].activity,null);
    assert.equal(data.rows[7].title,'成都玉皇山猫头线');
    assert.equal(data.rows[7].district,'峨眉山市');
    assert.equal(data.rows[5].likes,0);
    for (const field of ['downloads','favorites','date','distanceKm']) assert.equal(data.rows[5][field], null);
    assert.equal(JSON.parse(JSON.stringify(data)).rows[5].downloads,null);
    assert(result.hasNext);
    const links=result.rows.map(r=>r.path);
    assert.equal(inspectList('advance',2,links).state,'clicked');
    assert.equal(inspectList('advance',2,[]).state,'pause');
    document.body.innerText='拖动滑块完成拼图';
    const challenge=inspectList('advance',2,links);
    assert.equal(challenge.state,'pause');
    assert(Number.isFinite(Date.parse(challenge.captchaDetectedAt)));
    document.body.innerText='访问过于频繁';
    const blocked=inspectList('read');
    assert.equal(blocked.intervention,true);
    assert.equal(blocked.captchaDetectedAt,undefined);
    assert.equal(clicks,1);
    document.body.innerText='';
    next.tagName='SPAN';
    assert.equal(inspectList('read').hasNext,false);
    fields.trackType='驾车';
    assert.equal(inspectList('read').state,'pause');
  } finally {
    delete globalThis.document;delete globalThis.location;delete globalThis.getComputedStyle;
  }
});

test('缺少链接、标题和地区时保留记录，仍能识别重复页面',async()=>{
  const root=new Folder('growthX-data');
  const batch=await openBatch(root,false);
  const sample=view();
  sample.rows.push({title:'示例山'}, {title:null, area:'乐山'});
  const data=await snapshot(sample,'样本');
  assert.equal(data.rows[1].key,null);
  assert.equal(data.rows[1].city,null);
  assert.equal(data.rows[2].title,null);
  await batch.save(sample);
  assert.equal(batch.progress.records,3);
  await assert.rejects(batch.save({...sample,page:2}),/整页内容重复/);
});

test('第 7 页旧格式断点可接续第 8 页，70 条变为 80 条',async()=>{
  const root=new Folder('growthX-data');
  const batch=await openBatch(root,false);
  const dir=root.files.get('两步路').files.get('四川省').files.get('全部').files.get('综合排名').files.get(batch.progress.batch);
  const page = n=>({...view(n),rows:Array.from({length:10},(_,i)=>({
    ...view(n).rows[0],path:'/track/t-'+n+'-'+i+'.htm',distanceKm:null,displayedDate:null,
    ...(n===8 && i===7 ? {type:null,title:'成都玉皇山猫头线'} : {})
  }))});
  for(let n=1;n<=7;n++) await batch.save(page(n));
  const legacy=JSON.parse(dir.files.get('json').files.get('0007.json'));
  delete legacy.formatVersion;
  dir.files.get('json').files.set('0007.json',JSON.stringify(legacy));
  const checkpoint=JSON.parse(dir.files.get('progress.json'));
  delete checkpoint.lastDigest;
  dir.files.set('progress.json',JSON.stringify(checkpoint));
  const untouched=dir.files.get('json').files.get('0007.json');
  const oldFolder=new Folder('html');
  oldFolder.files.set('0007.html','旧文件原样保留');
  dir.files.set('html',oldFolder);
  const resume=await openBatch(root,true);
  assert.equal(resume.progress.records,70);
  assert.deepEqual(dir.files.get('json').reads,['0007.json']);
  await resume.save(page(8));
  assert.equal(resume.progress.records,80);
  assert.equal(dir.files.get('json').files.get('0007.json'),untouched);
  const latest=await openBatch(root,true);
  assert.equal(latest.progress.last,8);
  assert.equal(await latest.save(page(8)),false);
  await latest.finish();
  assert.deepEqual(oldFolder.reads,[]);
  assert.deepEqual([...oldFolder.files],[['0007.html','旧文件原样保留']]);
});

test('页面已落盘而进度写入中断时，仍从上一个断点恢复',async()=>{
  const root=new Folder('growthX-data');
  const batch=await openBatch(root,false);
  const dir=root.files.get('两步路').files.get('四川省').files.get('全部').files.get('综合排名').files.get(batch.progress.batch);
  await batch.save(view(1));
  dir.fail='progress.json';
  await assert.rejects(batch.save(view(2)),/中断/);
  assert(dir.files.get('json').files.has('0002.json'));
  assert.equal(batch.progress.last,1);
  dir.fail=null;
  const resumed=await openBatch(root,true);
  assert.equal(resumed.progress.last,1);
  assert.equal(await resumed.save(view(2)),true);
  assert.equal(resumed.progress.records,2);
  const json=dir.files.get('json');
  const changed=JSON.parse(json.files.get('0002.json'));
  changed.rows[0].downloads++;
  json.files.set('0002.json',JSON.stringify(changed));
  await assert.rejects(openBatch(root,true),/断点页面与进度不符/);
  json.files.delete('0001.json');
  await assert.rejects(resumed.finish(),/缺失/);
  assert.notEqual(resumed.progress.status,'已完成');
});

test('只统计实际新增的页数和记录，耗时不重叠，暂停后计时冻结',()=>{
  let t=0;
  const meter=new PageMonitor(()=>t);
  meter.begin(1);
  t=100; meter.observe({...view(),extractMs:12},true);
  t=800; meter.observe({...view(),extractMs:6},true);
  meter.stage('parse');
  t=1000; meter.complete(10,true);
  const first=meter.metrics();
  assert.equal(first.ppm,null);
  assert.equal(first.rpm,null);
  assert.equal(first.times.extract,18);
  assert.equal(Object.values(first.times).reduce((a,b)=>a+b),1000);
  meter.begin(1);
  t+=100; meter.complete(10,false);
  assert.equal(meter.pages,1);
  for (let p=2;p<=21;p++) {
    meter.begin(p);
    t+=500;
    meter.complete(5,true);
  }
  assert.equal(meter.recent.length,20);
  assert.equal(meter.metrics().recent,500);
  assert.equal(meter.slowest,1000);
  meter.freeze();
  const frozen=meter.metrics();
  t+=32000;
  assert.deepEqual(meter.metrics(),frozen);
});

test('旧断点继续写入每页计时，分段不重复，读回校验不修改旧页',async()=>{
  const root=new Folder('growthX-data');
  let dir,t=0;
  const seed=await openBatch(root,false,d=>{dir=d});
  await seed.save(view(1));
  const json=dir.files.get('json');
  const old=json.files.get('0001.json');
  const batch=await openBatch(root,true);
  const m=new PageMonitor(()=>t);
  t=24000; m.begin(2,'navigate');
  t+=10; m.stage('load');
  t+=120; m.observe({...view(2),extractMs:2},true);
  t+=700; m.observe({...view(2),extractMs:3},true);
  const before=dir.writes.length;
  await batch.save(view(2),key=>{
    if(key==='check')t+=5;
    if(key==='write')t+=25;
    m.stage(key);
  },()=>m.pageTiming());
  const saved=JSON.parse(json.files.get('0002.json'));
  const {startedAt,...ms}=saved.timing;
  assert(Number.isFinite(Date.parse(startedAt)));
  assert.deepEqual(ms,{durationMs:835,waitMs:128,stableMs:697,parseMs:10});
  assert.equal(dir.writes.length-before,1);
  assert.deepEqual(json.writes,['0001.json','0002.json']);
  assert.equal(json.files.get('0001.json'),old);
  assert(!dir.reads.includes('errors.json'));
  const reopened=await openBatch(root,true);
  assert.equal(reopened.progress.last,2);
  assert.equal(reopened.previousStartedAt,startedAt);
  saved.timing.durationMs=0;
  json.files.set('0002.json',JSON.stringify(saved));
  await assert.rejects(openBatch(root,true),/断点页面与进度不符/);
});

test('验证码跨窗口保留、重复点击不重记、断点清除中断不覆盖首次恢复时间',async()=>{
  const root=new Folder('growthX-data');
  let dir;
  const batch=await openBatch(root,false,d=>{dir=d});
  await batch.save(view(1));
  const previous={reason:'历史故障'};
  dir.files.set('errors.json',JSON.stringify([previous]));
  const captcha={detectedAt:'2026-12-23T14:30:00.000Z',targetPage:2};
  await batch.pause('验证',captcha);
  const before=dir.writes.length;
  const preview=await openBatch(root,true,undefined,{preview:true});
  assert.equal(preview.pendingCaptcha.detectedAt,captcha.detectedAt);
  const resumed=await openBatch(root,true);
  await resumed.pause('验证',{...captcha,detectedAt:'2026-12-23T14:30:03.000Z'});
  assert.equal(dir.writes.length,before);
  const resumedAt='2026-12-23T14:30:23.100Z';
  dir.fail='progress.json';
  await assert.rejects(resumed.resumeCaptcha(resumedAt),/写入中断/);
  dir.fail=null;
  const retry=await openBatch(root,true);
  await retry.resumeCaptcha('2026-12-23T14:30:30.000Z');
  assert.equal(retry.progress.pendingCaptcha,undefined);
  assert.deepEqual(JSON.parse(dir.files.get('errors.json')),[previous,{
    event:'captcha',lastSavedPage:1,...captcha,resumedAt
  }]);
  await retry.save(view(2));
  assert.equal((await openBatch(root,true)).progress.records,2);
});

test('验证码日志写入失败可从断点补记，日志损坏不覆盖也不阻塞续采',async()=>{
  const root=new Folder('growthX-data');
  let dir;
  const batch=await openBatch(root,false,d=>{dir=d});
  const captcha={detectedAt:'2026-12-23T14:30:00.000Z',targetPage:1};
  dir.fail='errors.json';
  const fallback=await batch.pause('验证',captcha);
  assert.equal(fallback.resumedAt,null);
  dir.fail=null;
  const recovered=await openBatch(root,true);
  const resumedAt='2026-12-23T14:30:25.000Z';
  await recovered.resumeCaptcha(resumedAt);
  assert.deepEqual(JSON.parse(dir.files.get('errors.json')),[{...fallback,resumedAt}]);
  await recovered.save(view(1));
  dir.files.set('errors.json','损坏');
  await recovered.pause('验证',{detectedAt:'2026-12-23T14:31:00.000Z',targetPage:2});
  const event=await recovered.resumeCaptcha('2026-12-23T14:31:16.000Z');
  assert.equal(event.targetPage,2);
  assert.equal(dir.files.get('errors.json'),'损坏');
  await recovered.save(view(2));
  assert.equal(recovered.progress.last,2);
});

test('正常页面无额外读写，追加故障兼容旧记录且不覆盖损坏日志',async()=>{
  const root=new Folder('growthX-data');
  let dir;
  const batch=await openBatch(root,false,d=>{dir=d});
  const stages=[];
  await batch.save(view(1),name=>stages.push(name));
  assert.deepEqual(stages,['parse','check','serialize','write','commit']);
  assert.deepEqual(dir.writes,['metadata.json','progress.json','progress.json']);
  assert.deepEqual(dir.files.get('json').writes,['0001.json']);
  assert(!dir.reads.includes('errors.json'));
  const progress=dir.files.get('progress.json');
  const first={reason:'旧版故障',last:1};
  dir.files.set('errors.json',JSON.stringify([first]));
  await appendFailure(dir,{reason:'写入失败',last:1});
  assert.deepEqual(JSON.parse(dir.files.get('errors.json')),[first,{reason:'写入失败',last:1}]);
  dir.files.set('errors.json','异常残片');
  await assert.rejects(appendFailure(dir,{}),/不完整/);
  assert.equal(dir.files.get('errors.json'),'异常残片');
  assert.equal(dir.files.get('progress.json'),progress);
});

function mockGlobals(t,stubs) {
  for(const [key,value] of Object.entries(stubs)) {
    const prior=Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{if(prior)Object.defineProperty(globalThis,key,prior);else delete globalThis[key];});
  }
}

test('空目录预览不写盘，从当前页新建的批次按实际保存页数恢复',async()=>{
  const root=new Folder('growthX-data');
  const preview=()=>openBatch(root,true,undefined,{preview:true});
  assert.equal(await preview(),null);
  assert.equal(root.files.size,0);
  const batch=await openBatch(root,false,undefined,{firstPage:8});
  assert.equal((await preview()).firstPage,8);
  await assert.rejects(batch.save(view(1)),/页码/);
  await batch.save(view(8));
  const progress=await preview();
  assert.equal(progress.last,8);
  assert.equal(progress.pages.length,1);
  const resumed=await openBatch(root,true);
  await resumed.save(view(9));
  assert.equal(resumed.progress.pages.length,2);
  assert.equal(resumed.progress.records,2);
});

test('面板记住目录，重开自动恢复 7 页 70 条，授权失效可重试且不自动采集',async t=>{
  const root=new Folder('growthX-data');
  let dir, selections=0, advances=0, navigations=0, requests=0;
  const batch=await openBatch(root,false,d=>{dir=d});
  const page=n=>({...view(n),hasNext:n<8,rows:Array.from({length:10},(_,i)=>({
    ...view(n).rows[0],path:'/track/t-'+n+'-'+i+'.htm'
  }))});
  for(let i=1;i<=7;i++) await batch.save(page(i));
  await batch.pause('手动暂停');
  const writes=dir.writes.length;
  const files=dir.files.get('json');
  const db=new Map();
  const indexedDB={open(){
    const req={result:{
      close(){},
      transaction(){
        const tx={objectStore:()=>({
          get:key=>({result:db.get(key)}),
          put:(value,key)=>{db.set(key,value);return {result:key};}
        })};
        queueMicrotask(()=>tx.oncomplete());
        return tx;
      }
    }};
    queueMicrotask(()=>req.onsuccess());
    return req;
  }};
  let elements;
  const el=id=>{
    if(!elements.has(id))elements.set(id,{dataset:{},children:[],textContent:''});
    return elements.get(id);
  };
  let turn=0;
  const reopen=async()=>{
    elements=new Map();
    el('limit').value='3';
    el('pages').textContent=el('count').textContent='—';
    await import('../panel.js?open='+(++turn));
  };
  root.requestPermission=async()=>{requests++;return root.permission='granted';};
  mockGlobals(t,{
    indexedDB,location:{search:'?tab=13'},document:{getElementById:el},
    window:{showDirectoryPicker:async()=>{selections++;return root;}},
    navigator:{locks:{request:(_id,_options,fn)=>fn(true)}},
    setTimeout:fn=>{fn();},
    chrome:{runtime:{getManifest:()=>({version:'1.2.0'})},tabs:{update:async()=>{navigations++;}},
      scripting:{executeScript:async({args:[action]})=>{
        if(action==='advance')advances++;
        return [{result:page(8)}];
      }}}
  });
  await reopen();
  assert.equal(selections,0);
  await el('folder').onclick();
  assert.equal(db.get('root'),root);
  assert.equal(el('resume').textContent,'从第 8 页继续采集');
  await reopen();
  assert.equal(el('state').textContent,'已恢复');
  assert.equal(el('pages').textContent,7);
  assert.equal(el('count').textContent,70);
  assert.equal(el('limit').value,'10');
  assert.equal(el('resume').textContent,'从第 8 页继续采集');
  assert.equal(el('resume').disabled,true);
  assert.equal(el('resume').hidden,false);
  assert.equal(el('folder').textContent,'更换目录');
  assert.deepEqual(files.reads,['0007.json','0007.json']);
  root.permission='prompt';
  await reopen();
  assert.equal(el('authorize').hidden,false);
  assert.equal(el('resume').hidden,true);
  assert.equal(requests,0);
  assert.equal(files.reads.length,2);
  await el('authorize').onclick();
  assert.equal(requests,1);
  assert.equal(el('resume').textContent,'从第 8 页继续采集');
  assert.equal(dir.writes.length,writes);
  assert.equal(files.writes.length,7);
  assert.equal(selections,1);
  el('consent').checked=true;
  el('consent').onchange();
  assert.equal(el('resume').disabled,false);
  await el('resume').onclick();
  assert.equal(el('pages').textContent,8);
  assert.equal(el('count').textContent,80);
  assert.equal(el('state').textContent,'已完成');
  assert.equal(navigations+advances,0);
  assert.equal(files.writes.length,8);
  await reopen();
  assert.equal(el('resume').hidden,true);
  assert.equal(el('state').textContent,'已完成');
  files.files.set('0008.json','损坏');
  await reopen();
  assert.equal(el('resume').hidden,true);
  assert.equal(el('start').disabled,true);
  assert.match(el('message').textContent,/不完整/);
  assert.equal(dir.files.has('errors.json'),false);
  assert.equal(selections,1);
});

test('每分钟最多五页，处理超过十二秒时不补等也不追赶，限速等待可以立即暂停',async t=>{
  let now=0;
  const signal=new AbortController().signal;
  const starts=[];
  const meter=new PageMonitor(()=>now);
  const waits=[];
  mockGlobals(t,{setTimeout:(fn,ms)=>{
    waits.push(ms);
    now+=ms;
    queueMicrotask(fn);
  }});
  for(let i=1;i<=13;i++){
    meter.begin(i);
    starts.push(now);
    now+=i===11 ? 14000 : 2800;
    meter.complete(10,true);
    if(i===10){
      assert.equal(meter.metrics().ppm,5);
      assert.equal(meter.metrics().rpm,50);
      assert.equal(meter.metrics().avg,2800);
    }
    await waitForPageSlot(meter.pageStart+pageIntervalMs,signal,()=>now);
  }
  assert.deepEqual(starts.slice(0,6),[0,12000,24000,36000,48000,60000]);
  for (const t of starts) assert(starts.filter(x=>x>=t && x<t+60000).length<=5);
  assert.deepEqual(starts.slice(10),[120000,134000,146000]);
  assert.deepEqual(waits,Array(12).fill(9200));
  const ctrl=new AbortController();
  const waiting=waitForPageSlot(now+pageIntervalMs,ctrl.signal,()=>now);
  ctrl.abort();
  await assert.rejects(waiting,{name:'AbortError'});
});

test('面板端到端模拟：旧断点续采、验证暂停、写入失败、日志失败回退和恢复',async t=>{
  const root=new Folder('growthX-data');
  let dir, current=1, block=false, copied, now=0;
  const seed=await openBatch(root,false,d=>{dir=d});
  await seed.save(view(1));
  dir.files.set('errors.json','[]');
  const json=dir.files.get('json');
  const elements=new Map();
  const el=id=>{
    if(!elements.has(id)) elements.set(id,{dataset:{},children:[],textContent:''});
    return elements.get(id);
  };
  el('steps').children=Array.from({length:4},()=>({dataset:{},setAttribute(){},removeAttribute(){}}));
  const table=el('timings');
  table.rows=table.children;
  table.insertRow=()=>{
    const row={cells:[],insertCell(){const cell={};this.cells.push(cell);return cell;}};
    table.rows.push(row);
    return row;
  };
  const stubs={
    location:{search:'?tab=7'},
    document:{getElementById:el},
    window:{showDirectoryPicker:async()=>root},
    navigator:{locks:{request:(_id,_options,fn)=>fn(true)},clipboard:{writeText:async s=>{copied=s;}}},
    performance:{now:()=>now},
    setTimeout:(fn,ms)=>{now+=ms;queueMicrotask(fn);},
    chrome:{runtime:{getManifest:()=>({version:'1.3.4'})},scripting:{executeScript:async({args:[action]})=>{
      if(action==='advance'){ current++; return [{result:{state:'clicked'}}]; }
      if(block && current===2)return [{result:{state:'pause',intervention:true,reason:'验证码',
        captchaDetectedAt:new Date().toISOString()}}];
      const data=view(current);
      data.context={urlPage:current,domPage:current,cards:1};
      data.rows[0].type=null;
      return [{result:data}];
    }}}
  };
  mockGlobals(t,stubs);
  await import('../panel.js');
  await el('folder').onclick();
  el('limit').value='3';
  el('consent').checked=true;
  block=true;
  await el('resume').onclick();
  assert.equal(current,2);
  const paused=JSON.parse(dir.files.get('errors.json'));
  assert.equal(paused.length,1);
  assert.equal(paused[0].event,'captcha');
  assert.equal(paused[0].lastSavedPage,1);
  assert.equal(paused[0].targetPage,2);
  assert.equal(paused[0].resumedAt,null);
  await el('resume').onclick();
  assert.deepEqual(JSON.parse(dir.files.get('errors.json')),paused);
  assert.equal(el('ppm').textContent,'—');
  assert.equal(table.rows.length,0);
  el('breakdown').open=true;
  el('breakdown').ontoggle();
  assert.equal(table.rows.length,9);
  block=false;
  json.fail='0002.json';
  await el('resume').onclick();
  const [event,...reports]=JSON.parse(dir.files.get('errors.json'));
  assert(Date.parse(event.resumedAt)>=Date.parse(event.detectedAt));
  assert.equal(reports.length,1);
  assert.equal(reports[0].stage,'写入页文件');
  assert.equal(reports[0].last,1);
  assert.equal(reports[0].target,2);
  assert.equal(reports[0].domPage,2);
  assert.deepEqual(reports[0].missing[1],['type']);
  assert.doesNotMatch(el('report').value,/禁止导出|13800000000|\/track\/|<script>|\/Users\//);
  assert.equal(el('steps').children[3].dataset.state,'failed');
  json.fail=null;
  dir.fail='progress.json';
  await el('resume').onclick();
  const failedCommit=JSON.parse(el('report').value);
  assert.equal(failedCommit.stage,'提交断点');
  assert.equal(failedCommit.jsonWritten,true);
  assert.equal(failedCommit.checkpointCommitted,false);
  assert.equal(JSON.parse(dir.files.get('progress.json')).last,1);
  dir.fail='errors.json';
  json.fail='0002.json';
  await el('resume').onclick();
  assert.match(el('failureStatus').textContent,/未能写入/);
  await el('copy').onclick();
  assert.equal(JSON.parse(copied).target,2);
  dir.fail=json.fail=null;
  await el('resume').onclick();
  assert.equal(JSON.parse(dir.files.get('progress.json')).last,3);
  assert.equal(JSON.parse(dir.files.get('errors.json')).length,3);
  assert.deepEqual(JSON.parse(dir.files.get('errors.json'))[0],event);
  assert(JSON.parse(json.files.get('0003.json')).timing.durationMs>=0);
  assert.equal(el('failure').hidden,true);
  assert.equal(el('steps').children[3].dataset.state,'done');
  assert.match(el('paceLabel').textContent,/每分钟最多 5 页.*12 秒/);
  assert.equal(el('ppm').textContent,'5.0');
  assert.equal(el('rpm').textContent,'5.0');
  assert.match(el('recent').textContent,/最近 2 页/);
  assert.equal(table.rows.length,9);
  const cells=table.rows.at(-1).cells;
  assert.equal(cells[0].textContent,'提交断点');
  assert.match(cells[2].textContent,/ms| s/);
  assert.match(cells[3].textContent,/ms| s/);
  assert.match(cells[4].textContent,/%/);
});
