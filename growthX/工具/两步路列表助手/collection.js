export const sample = '四川 · 全部类型 · 全部长度 · 综合排名';
export const pad = n => String(n).padStart(4, '0');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
export const pagesPerMinute = 5;
export const pageIntervalMs = 60000 / pagesPerMinute;

// 每次以实际开始时间为基准，不积攒额度。等待期间不读取网页，暂停可立即打断。
export async function waitForPageSlot(deadline, signal, now = () => performance.now()) {
  for (;;) {
    signal.throwIfAborted();
    const remaining = deadline - now();
    if (remaining <= 0) return;
    await new Promise((resolve,reject)=>{
      const abort = () => {
        clearTimeout(timer);
        reject(signal.reason);
      };
      const timer = setTimeout(()=>{
        signal.removeEventListener('abort',abort);
        resolve();
      },Math.ceil(remaining));
      signal.addEventListener('abort',abort,{once:true});
    });
  }
}
const timestamp = () => new Date().toISOString();
const clean = s => s.replace(/[\w.+-]+@[\w.-]+\.[a-z]+/gi, '〔邮箱〕')
  .replace(/(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}/g, '〔电话〕')
  .replace(/(?:微信|QQ|vx|联系方式)\s*[:：]?\s*[\w-]{5,}/gi, '〔联系信息〕');

export async function digest(value) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
}

// 只保留分析字段，源链接仅用于生成批次内可比的去重标记。
export async function snapshot(view, batch, stage = () => {}) {
  stage('parse');
  const rows = await Promise.all(view.rows.map(async (r, i) => {
    const [city, district] = (r.area ?? '').split(/\s*[-－]\s*/, 2);
    const date = r.displayedDate || null;
    const valid = !!date && date > '1970-12-31' && Number.isFinite(Date.parse(date)) &&
      new Date(date).toISOString().slice(0,10) === date;
    return {
      key: r.path ? await digest(batch + '|' + r.path) : null, position: i + 1,
      activity: r.type || null, official: r.official, title: clean(r.title || '') || null,
      city: clean(city) || null, district: clean(district || '') || null,
      distanceKm: Number.isFinite(r.distanceKm) ? r.distanceKm : null,
      displayedDate: date, date: valid ? date : null, likes: r.likes ?? null,
      downloads: r.downloads ?? null, favorites: r.favorites ?? null
    };
  }));
  stage('check');
  const fingerprint = await pageFingerprint(rows);
  return { formatVersion:2, batch, sample, page: view.page, savedAt: timestamp(), fingerprint, rows };
}

async function pageFingerprint(rows) {
  const keys = rows.map(r => r.key).filter(Boolean);
  if (new Set(keys).size !== keys.length) throw Error('同页轨迹重复，请检查列表');
  // 缺链接的记录不伪造轨迹标识，只用其内容参与整页查重。
  const identities = rows.map(r => r.key ?? JSON.stringify([r.title,r.city,r.district,r.distanceKm,r.date]));
  return digest(identities.sort().join(','));
}

async function writeJson(dir, name, payload, onWrite) {
  const serialized = JSON.stringify(payload);
  onWrite?.();
  const handle = await dir.getFileHandle(name, {create:true});
  const out = await handle.createWritable();
  try {
    await out.write(serialized);
    await out.close();
    return serialized;
  } catch (e) {
    await out.abort().catch(() => {});
    throw e;
  }
}
async function readJson(dir, name) {
  const handle = await dir.getFileHandle(name);
  const contents = await (await handle.getFile()).text();
  try {
    return JSON.parse(contents);
  } catch {
    throw Error(name + ' 文件不完整，已停止以保护断点');
  }
}

// 兼容 1.0.0（无 formatVersion）与 1.0.1。仅核对最后一次提交的页面。
async function verifyCheckpoint(json, progress) {
  const end = progress.pages.at(-1);
  if (!end) return;
  const last = await readJson(json, pad(end.page) + '.json');
  if (!last || last.batch !== progress.batch || last.sample !== sample || last.page !== end.page ||
      !Array.isArray(last.rows) || last.rows.length !== end.count ||
      last.rows.some((row,i) => row?.position !== i+1) ||
      last.fingerprint !== end.fingerprint || await pageFingerprint(last.rows) !== end.fingerprint ||
      (progress.lastDigest && await digest(JSON.stringify(last)) !== progress.lastDigest)) {
    throw Error('断点页面与进度不符，已停止以保护已有数据');
  }
  return last.timing?.startedAt;
}
// 普通翻页不读写日志。保留旧数组，既有文件无法解析时不覆盖。
async function readLog(dir) {
  let log;
  try {
    log = await readJson(dir,'errors.json');
  } catch (error) {
    if (error.name !== 'NotFoundError') throw error;
    log = [];
  }
  if (!Array.isArray(log)) throw Error('已有错误记录格式不匹配');
  return log;
}
export async function appendFailure(dir, report) {
  const log = await readLog(dir);
  log.push(report);
  await writeJson(dir,'errors.json',log);
}

// 同一次验证只占一行。恢复时若上次日志没写成功，用断点中的事件补齐。
async function recordCaptcha(dir, event) {
  try {
    const log = await readLog(dir);
    const existing = log.findLast(item=>item?.event==='captcha' &&
      item.detectedAt===event.detectedAt && item.lastSavedPage===event.lastSavedPage &&
      item.targetPage===event.targetPage);
    if (!existing) log.push(event);
    else if (existing.resumedAt || !event.resumedAt) return;
    else existing.resumedAt = event.resumedAt;
    await writeJson(dir,'errors.json',log);
  } catch {
    // 日志失败也允许正常续采，由面板提供可复制的事件。
    return event;
  }
}

const sampleFolders = ['两步路','四川省','全部','综合排名'];
export async function openBatch(root, resume, onBatch, {preview=false, firstPage=1}={}) {
  if (root.name !== 'growthX-data') throw Error('请选择仓库内的 growthX-data 文件夹');
  if (preview && !resume) throw Error('预览时不能新建批次');
  if (!Number.isSafeInteger(firstPage) || firstPage<1) throw Error('起始页无效');
  let dir = root;
  for (const segment of sampleFolders) {
    try {
      dir = await dir.getDirectoryHandle(segment, {create:!resume});
    } catch (error) {
      if (preview && error.name === 'NotFoundError') return null;
      throw error;
    }
  }
  if (resume) {
    const names = [];
    for await (const [name, entry] of dir.entries()) {
      if (entry.kind === 'directory' && /^\d{8}_\d{6}_\d{3}$/.test(name)) names.push(name);
    }
    if (!names.length && preview) return null;
    if (!names.length) throw Error('目录里还没有批次');
    dir = await dir.getDirectoryHandle(names.sort().at(-1));
  } else {
    const local = new Date(Date.now() - new Date().getTimezoneOffset() * 60000);
    const id = local.toISOString().slice(0,23).replace(/[-:]/g,'').replace(/[T.]/g,'_');
    dir = await dir.getDirectoryHandle(id,{create:true});
    await writeJson(dir,'metadata.json',{version:1, batch:id, sample, createdAt:timestamp(), source:'www.2bulu.com', pageSize:10});
  }
  const meta = await readJson(dir,'metadata.json');
  if (meta.version !== 1 || meta.batch !== dir.name || meta.sample !== sample) throw Error('批次不匹配');
  onBatch?.(dir);
  const json = await dir.getDirectoryHandle('json',{create:!resume});
  let progress = resume ? await readJson(dir,'progress.json') :
    {batch:dir.name, ...(firstPage>1 ? {firstPage} : {}), last:0, records:0, pages:[], status:'待开始'};
  const first = progress?.firstPage ?? 1;
  if (progress?.batch !== dir.name || !Array.isArray(progress.pages) || !Number.isSafeInteger(first) || first<1 ||
      progress.last !== (progress.pages.length ? first+progress.pages.length-1 : 0) ||
      !progress.pages.every((p,i)=>p?.page === i+first && Number.isInteger(p.count) && p.count>0 &&
        /^[a-f0-9]{64}$/.test(p.fingerprint)) ||
      progress.pages.reduce((sum,p)=>sum+p.count,0) !== progress.records) {
    throw Error('进度不连续，暂停以保护已有文件');
  }
  const previousStartedAt = resume ? await verifyCheckpoint(json,progress) : undefined;
  if (preview) return progress;
  const fingerprints = new Set(progress.pages.map(p=>p.fingerprint));
  async function commit(change) {
    const next = {...progress, ...change, updatedAt:timestamp()};
    await writeJson(dir,'progress.json', next);
    progress = next;
  }
  if (!resume) await commit({});
  return {
    previousStartedAt,
    get progress(){return progress},
    async pause(reason, captcha) {
      if (!captcha) return commit({status:'已暂停', reason});
      if (progress.pendingCaptcha) return;
      const pendingCaptcha = {
        event:'captcha', lastSavedPage:progress.last, targetPage:captcha.targetPage,
        detectedAt:captcha.detectedAt, resumedAt:null
      };
      await commit({status:'已暂停',reason,pendingCaptcha});
      return recordCaptcha(dir,pendingCaptcha);
    },
    async resumeCaptcha(resumedAt) {
      if (!progress.pendingCaptcha) return;
      const event = {...progress.pendingCaptcha,resumedAt};
      const unsaved = await recordCaptcha(dir,event);
      await commit({pendingCaptcha:undefined, status:'采集中', reason:''});
      return unsaved;
    },
    async save(view, stage = () => {}, readTiming) {
      const data = await snapshot(view,dir.name,stage);
      const {page, fingerprint, rows} = data;
      if (page === progress.last && progress.pages.at(-1)?.fingerprint === fingerprint) return false;
      if (page !== (progress.last ? progress.last+1 : first)) throw Error('页码或断点内容不符，请返回最近已保存页或下一页');
      if (fingerprints.has(fingerprint)) throw Error('整页内容重复，未写入');
      if (readTiming) data.timing = readTiming();
      stage('serialize');
      const serialized = await writeJson(json,pad(page) + '.json',data,()=>stage('write'));
      stage('commit');
      const lastDigest = await digest(serialized);
      await commit({status:'已保存', last:page, lastDigest, records:progress.records + rows.length, reason:'',
        pages:[...progress.pages,{page,fingerprint,count:rows.length}]});
      fingerprints.add(fingerprint);
      return true;
    },
    async finish() {
      const files = new Set();
      for await (const [name, entry] of json.entries()) if (entry.kind === 'file') files.add(name);
      if (progress.pages.some(p=>!files.has(pad(p.page)+'.json'))) throw Error('有页面文件缺失，请检查批次目录');
      await commit({status:'已完成', reason:''});
    }
  };
}

export function listError(view) {
  const error = Error(view.reason);
  if (view.intervention) error.name = 'Intervention';
  if (view.captchaDetectedAt) error.captchaDetectedAt = view.captchaDetectedAt;
  return error;
}

export async function waitForList(check, allowed, signal, delay = sleep, observe) {
  let previous;
  for (let i=0;i<45;i++) {
    signal.throwIfAborted();
    const view = await check();
    signal.throwIfAborted();
    const candidate = view?.state === 'ready' && allowed.includes(view.page);
    observe?.(view,candidate);
    if (view?.state === 'pause') throw listError(view);
    if (candidate) {
      // 每次提取耗时不同，不能参与列表稳定性比较。
      const mark = JSON.stringify([view.page,view.rows,view.hasNext]);
      if (previous === mark) return view;
      previous = mark;
    } else previous = null;
    await delay(700);
  }
  throw Error('等待列表超时，请检查页码、页面加载和验证提示');
}
