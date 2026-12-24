import {inspectList} from './reader.js';
import {appendFailure, listError, openBatch, pageIntervalMs, pagesPerMinute, waitForList, waitForPageSlot} from './collection.js';
import {PageMonitor, groups, stages} from './monitor.js';
import {rememberDirectory, rememberedDirectory} from './directory.js';

const el = id => document.getElementById(id);
const paceLabel = '每分钟最多 '+pagesPerMinute+' 页';
el('paceLabel').textContent = paceLabel+'，相邻两页至少间隔 '+pageIntervalMs/1000+' 秒开始采集。';
const tabId = Number(new URLSearchParams(location.search).get('tab'));
let root, controller, busy = false;
let restoring = true, pending, checkpoint, currentPage;
let monitor, goal, savedPages = 0, timer;
let nextAt = null;

const seconds = ms => ms == null ? '—' : (ms/1000).toFixed(2)+' s';
const millis = ms => ms == null ? '—' : ms >= 1000 ? seconds(ms) : ms.toFixed(1)+' ms';
function clock(ms) {
  const s = Math.floor(ms/1000);
  return [Math.floor(s/60),s%60].map(n=>String(n).padStart(2,'0')).join(':');
}
function put(node, value) {
  if (node.textContent !== value) node.textContent = value;
}

// 详情折叠时不构建表格，不为显示进度增加页面检查或写盘。
function showTimings(times) {
  const rows = monitor.recent;
  const total = rows.reduce((s,p)=>s+p.ms,0);
  const body = el('timings');
  const keys = groups.flat();
  if (!body.children.length) {
    for (const key of keys) {
      const tr = body.insertRow();
      tr.insertCell().textContent = stages[key];
      for (let i=0;i<4;i++) tr.insertCell();
    }
  }
  keys.forEach((key,i)=>{
    const cells = body.rows[i].cells;
    const sum = rows.reduce((s,p)=>s+(p.times[key] ?? 0),0);
    put(cells[1],millis(times[key]));
    put(cells[2],millis(rows.at(-1)?.times[key]));
    put(cells[3],rows.length ? millis(sum/rows.length) : '—');
    put(cells[4],total ? (100*sum/total).toFixed(1)+'%' : '—');
  });
}
function paint() {
  if (!monitor) return;
  const m = monitor.metrics();
  const {target,phase,committed,stopped} = monitor;
  const step = groups.findIndex(group=>group.includes(phase));
  const prefix = target ? '第 '+target+' 页 · ' : '';
  put(el('phase'),prefix+(monitor.failed && monitor.operation ? stages[monitor.operation] :
    committed ? '已保存' : stages[phase]));
  put(el('duration'),nextAt==null ? millis(m.ms) :
    '距翻页 '+(Math.max(0,nextAt-performance.now())/1000).toFixed(1)+' s');
  Array.from(el('steps').children).forEach((node,i)=>{
    const state = committed || i<step ? 'done' : i!==step ? 'pending' :
      stopped==null ? 'active' : monitor.failed ? 'failed' : 'paused';
    if (node.dataset.state === state) return;
    node.dataset.state = state;
    if (i===step && !committed) node.setAttribute('aria-current','step');
    else node.removeAttribute('aria-current');
  });
  put(el('elapsed'),clock(m.active));
  put(el('avg'),seconds(m.avg));
  put(el('ppm'),m.ppm?.toFixed(1) ?? '—');
  put(el('rpm'),m.rpm?.toFixed(1) ?? '—');
  el('eta').hidden = !goal || !m.avg || savedPages>=goal || stopped!=null;
  if (!el('eta').hidden) {
    const interval = Math.max(pageIntervalMs,monitor.interval ?? m.avg);
    put(el('eta'),'预计还需 '+clock((goal-savedPages)*interval)+' · 目标 '+goal+' 页');
  }
  if (el('breakdown').open) {
    put(el('recent'),'最近 '+monitor.recent.length+' 页均值 '+seconds(m.recent)+'　本次最慢 '+seconds(monitor.slowest || null));
    showTimings(m.times);
  }
}
el('breakdown').ontoggle = paint;

function notice(state, message, warn = false) {
  el('state').textContent = state;
  el('state').dataset.warn = String(warn);
  el('message').textContent = message;
}
function controls() {
  const locked = busy || restoring;
  for (const id of ['consent','folder','limit','authorize']) el(id).disabled = locked;
  el('authorize').hidden = !pending;
  el('folder').textContent = root || pending ? '更换目录' : '选择文件夹';
  el('folder').className = root || pending ? 'change' : '';
  const resume = checkpoint && checkpoint.status !== '已完成';
  const here = root && checkpoint === null && currentPage > 1;
  const limit = Number(el('limit').value);
  const disabled = locked || !root || !el('consent').checked;
  el('resume').hidden = busy || !resume;
  el('resume').disabled = disabled || !resume || !!limit && savedPages >= limit;
  if (resume) el('resume').textContent = '从第 '+nextPage(checkpoint)+' 页继续采集';
  el('here').hidden = busy || !here;
  el('here').disabled = disabled || !here;
  if (here) el('here').textContent = '从第 '+currentPage+' 页开始采集';
  el('start').hidden = busy;
  el('start').disabled = disabled;
  el('start').textContent = here ? '从第 1 页开始' : '新建批次';
  for (const id of ['start','resume','here']) {
    el(id).className = id === (resume ? 'resume' : here ? 'here' : 'start') ? 'primary' : '';
  }
  el('pause').hidden = !busy;
  el('pause').disabled = !controller || controller.signal.aborted;
}
function nextPage(progress) {
  return progress.last ? progress.last+1 : progress.firstPage ?? 1;
}
function show(progress) {
  checkpoint = progress;
  savedPages = progress.pages.length;
  el('pages').textContent = savedPages;
  el('count').textContent = progress.records;
  el('path').textContent = 'growthX-data/两步路/四川省/全部/综合排名/' + progress.batch;
}
function describe(error) {
  if (error.name === 'NotAllowedError') return '目录权限不足，请重新选择保存位置';
  if (error.name === 'NotFoundError') return '批次或断点文件缺失，请检查目录';
  if (error.name === 'QuotaExceededError') return '可用空间不足，请检查磁盘';
  return error.message || '任务出现异常，请检查标签页和目录';
}
async function inspect(action = 'read', expected = 0, paths = []) {
  try {
    const [frame] = await chrome.scripting.executeScript({
      target:{tabId}, func:inspectList, args:[action,expected,paths]
    });
    if (!frame?.result) throw Error();
    return frame.result;
  } catch {
    const tab = await chrome.tabs.get(tabId).catch(()=>null);
    // 整页跳转可能使原页面来不及返回点击结果。只检查下一页，不重复点击。
    if (action === 'advance' && tab && (tab.status === 'loading' ||
      tab.url === 'https://www.2bulu.com/track/list-----21308-' + (expected+1) + '.htm')) {
      return {state:'clicked'};
    }
    if (tab?.status === 'loading' && action === 'read') return {state:'loading'};
    throw Error('无法读取原标签页，请检查页面或验证提示，必要时从列表重新打开插件');
  }
}
async function ready(target, signal) {
  monitor.stage('load');
  const view = await waitForList(()=>inspect(), [target], signal, undefined, (observed,candidate)=>{
    monitor.observe(observed,candidate);
    if (candidate) el('page').textContent = observed.page;
  });
  el('page').textContent = view.page;
  return view;
}
function showDiagnostic(title,report,status) {
  el('failure').hidden = false;
  el('failureTitle').textContent = title;
  el('report').value = JSON.stringify(report,null,2);
  el('copy').textContent = '复制诊断';
  el('failureStatus').textContent = status;
}
function warnUnlogged(event) {
  if (event) showDiagnostic('验证事件未写入',event,'请复制验证时间。原有日志保留，断点可继续使用。');
}
async function failure(error, batch, dir) {
  monitor.failed = true;
  const reason = describe(error);
  const report = monitor.report(error,reason,chrome.runtime.getManifest().version,dir?.name,batch?.progress);
  showDiagnostic('失败现场 · '+report.stage,report,'现场已保留在窗口，请在继续前复制。');
  notice('已暂停',reason,true);
  if (!dir) return;
  try {
    await appendFailure(dir,report);
    el('failureStatus').textContent = '已写入本批次 errors.json';
  } catch {
    el('failureStatus').textContent = '日志未能写入磁盘，请复制诊断后再继续。';
  }
}
el('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText(el('report').value);
    el('copy').textContent = '已复制';
  } catch {
    el('report').parentElement.open = true;
    el('report').select();
    el('copy').textContent = '请手动复制';
  }
};

async function pace(deadline, page, signal) {
  if (deadline<=performance.now()) return;
  nextAt = deadline;
  notice('等待中',paceLabel+'，准备采集第 '+page+' 页。');
  paint();
  try {
    await waitForPageSlot(deadline,signal);
  } finally {
    nextAt = null;
  }
}

async function run(resume, signal, firstPage) {
  let batch, dir;
  monitor = new PageMonitor();
  goal = Number(el('limit').value);
  el('failure').hidden = true;
  el('report').value = '';
  timer = setInterval(paint,250);
  try {
    notice('检查中','正在检查筛选条件和分页栏…');
    const limit = goal;
    const current = await inspect();
    const readyAt = new Date().toISOString();
    monitor.observed = current;
    // 已有批次在点击继续时仍显示验证，也要找到原断点，不能误记为已恢复。
    if (current.state !== 'ready' && !(resume && current.captchaDetectedAt)) {
      throw listError({...current,reason:current.reason || '列表未加载完整，请在页面稳定后重试'});
    }
    if (current.state==='ready') el('page').textContent = current.page;
    signal.throwIfAborted();
    if (!resume && firstPage>1 && current.page!==firstPage) throw Error('网页页码已变化，请重新打开面板确认起始页');
    batch = await openBatch(root, resume, folder=>{dir=folder;},{firstPage});
    const previous = checkpoint;
    show(batch.progress);
    if (resume && (previous?.batch!==checkpoint.batch || previous.last!==checkpoint.last)) {
      notice('断点已更新','已刷新最新进度，请确认起始页后再继续。',true);
      return;
    }
    const {last,status} = batch.progress;
    if (status === '已完成') {
      notice(status,'最近批次已到末页。需要重新采集时请选择新建批次。');
      return;
    }
    if (limit && savedPages >= limit) {
      notice('已暂停','已达到所选页数。可扩大范围后接续最近批次。');
      return;
    }
    const start = last || batch.progress.firstPage || 1;
    signal.throwIfAborted();
    if (current.captchaDetectedAt) throw listError(current);
    if (batch.progress.pendingCaptcha) {
      warnUnlogged(await batch.resumeCaptcha(readyAt));
      signal.throwIfAborted();
    }
    let target = current.page;
    // 短暂停顿后从最后一页已有时间戳恢复等待，不额外读盘。旧断点没有计时则直接开始。
    const priorStart = Date.parse(batch.previousStartedAt);
    const remaining = Number.isFinite(priorStart) ? pageIntervalMs-Math.max(0,Date.now()-priorStart) : 0;
    const resumeAt = performance.now()+Math.max(0,remaining);
    if (last && target===last+1) {
      await pace(resumeAt,target,signal);
      signal.throwIfAborted();
    }
    if (current.page !== start && !(last && current.page === last+1)) {
      target = start;
      monitor.begin(target,'navigate');
      notice('定位中','正在回到第 ' + start + ' 页…');
      await chrome.tabs.update(tabId, {url:'https://www.2bulu.com/track/list-----21308-' + start + '.htm'});
    } else monitor.begin(target);
    let view = await ready(target, signal);
    while (true) {
      signal.throwIfAborted();
      notice('保存中','正在写入第 ' + view.page + ' 页…');
      const saved = await batch.save(view,stage=>monitor.stage(stage),()=>monitor.pageTiming());
      monitor.complete(view.rows.length,saved);
      show(batch.progress);
      signal.throwIfAborted();
      if (!view.hasNext) {
        monitor.operation = 'finish';
        await batch.finish();
        show(batch.progress);
        notice('已完成','已到末页，已核对各页文件清单。');
        return;
      }
      if (limit && savedPages >= limit) {
        monitor.operation = 'pause';
        await batch.pause('本次页数已达上限');
        notice('已暂停','本批次已保存 ' + limit + ' 页。扩大采集范围后可继续。');
        return;
      }
      await pace(saved ? monitor.pageStart+pageIntervalMs : resumeAt,view.page+1,signal);
      signal.throwIfAborted();
      notice('采集中','第 ' + view.page + ' 页已保存，正在翻页…');
      monitor.begin(view.page+1,'navigate');
      monitor.observed = view;
      const action = await inspect('advance',view.page,view.rows.map(r=>r.path));
      if (action.state !== 'clicked') {
        if (action.context) monitor.observed = action;
        throw listError({...action,reason:action.reason || '列表有变化，未继续翻页'});
      }
      monitor.observed = null;
      notice('加载中','等待第 ' + (view.page+1) + ' 页的页码和内容稳定…');
      view = await ready(view.page+1, signal);
    }
  } catch(error) {
    monitor.freeze();
    if ((error.name === 'AbortError' && signal.aborted) || error.name === 'Intervention') {
      const reason = signal.aborted ? '手动暂停' : describe(error);
      notice('已暂停',reason,!signal.aborted);
      if (batch) {
        try {
          const captcha = error.captchaDetectedAt ? {
            detectedAt:error.captchaDetectedAt, targetPage:monitor.target ?? nextPage(batch.progress)
          } : undefined;
          warnUnlogged(await batch.pause(reason,captcha));
        }
        catch (e) { monitor.operation='pause'; await failure(e,batch,dir); }
      }
    } else {
      await failure(error,batch,dir);
    }
  } finally {
    clearInterval(timer);
    monitor.freeze();
    paint();
  }
}

async function start(resume, firstPage=1) {
  if (busy || restoring || !root || !el('consent').checked) return;
  controller = new AbortController();
  busy = true;
  controls();
  try {
    await navigator.locks.request('sichuan-list',{ifAvailable:true}, async lock => {
      if (!lock) return notice('未启动','已有采集任务运行中，请先暂停该任务',true);
      await run(resume,controller.signal,firstPage);
    });
  } catch(error) {notice('未启动',describe(error),true);}
  finally {busy = false; controller = null; controls();}
}
async function previewDirectory(handle) {
  root = pending = checkpoint = undefined;
  savedPages = 0;
  el('pages').textContent = el('count').textContent = '—';
  el('path').textContent = handle ? 'growthX-data/两步路/四川省/全部/综合排名/' : '首次使用请选择仓库内的 growthX-data 文件夹';
  if (!handle) return notice('待选择','选择一次保存目录，以后打开时会自动检查最近批次。');
  if (await handle.queryPermission({mode:'readwrite'}) !== 'granted') {
    pending = handle;
    return notice('待授权','已记住目录，请点击「重新授权」恢复访问。也可以更换目录。',true);
  }
  const progress = await openBatch(handle,true,undefined,{preview:true});
  root = handle;
  if (!progress) {
    checkpoint = null;
    el('pages').textContent = el('count').textContent = '0';
    return notice('待开始',currentPage>1 ? '目录内还没有批次，可从当前页或第 1 页开始。' : '目录内还没有批次，可以新建批次。');
  }
  show(progress);
  if (progress.status==='已完成') return notice('已完成','最近批次已到末页。需要重新采集时请选择新建批次。');
  const limit = Number(el('limit').value);
  if (limit && savedPages>=limit) el('limit').value = savedPages<10 ? '10' : '0';
  const next = nextPage(progress);
  const alignment = currentPage===next ? '当前页面与断点匹配。' :
    currentPage===progress.last ? '继续时会先核对当前页。' : '继续时会先定位到断点。';
  notice('已恢复','已保存 '+savedPages+' 页，下一页为第 '+next+' 页。'+alignment);
}

async function refresh(action) {
  restoring = true;
  controls();
  try {
    // 文件选择与授权必须直接由点击触发，打开窗口时只查询权限。
    let handle;
    if (action==='choose') {
      handle = await window.showDirectoryPicker({mode:'readwrite',id:'growthx-research'});
      el('storageWarning').hidden = true;
      await rememberDirectory(handle).catch(()=>{el('storageWarning').hidden=false;});
    } else if (action==='authorize') {
      handle = pending;
      if (await handle.requestPermission({mode:'readwrite'})!=='granted') {
        return notice('待授权','目录未获授权，可重试或更换目录。',true);
      }
    } else {
      handle = await rememberedDirectory().catch(()=>{el('storageWarning').hidden=false;});
    }
    notice('检查中','正在核对列表和最近一次保存的断点…');
    const view = await inspect().catch(error=>({reason:describe(error)}));
    currentPage = view.state==='ready' ? view.page : null;
    el('page').textContent = currentPage ?? '—';
    await previewDirectory(handle);
    if (!currentPage && !pending) notice('待检查',view.reason || '请等待列表加载完整后再开始。',true);
  } catch(error) {
    if (error.name !== 'AbortError') notice('待检查',describe(error),true);
  } finally {
    restoring = false;
    controls();
  }
}
el('folder').onclick = () => refresh('choose');
el('authorize').onclick = () => refresh('authorize');
el('limit').onchange = controls;
el('consent').onchange = controls;
el('start').onclick = () => start(false);
el('here').onclick = () => start(false,currentPage);
el('resume').onclick = () => start(true);
el('pause').onclick = () => {
  controller?.abort();
  notice('暂停中','等待当前操作结束…');
  controls();
};
await refresh('restore');
