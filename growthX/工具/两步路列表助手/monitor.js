// 计时只使用单调时钟。当前页在点击翻页前开始，断点提交后结束。
export const stages = {
  setup: '检查批次', navigate: '切换页面', load: '等待列表', stable: '确认列表稳定',
  extract: '提取列表字段', parse: '解析与脱敏', check: '校验与去重', serialize: 'JSON 序列化',
  write: '写入页文件', commit: '提交断点', finish: '核对文件清单', pause: '保存暂停状态'
};
export const groups = [
  ['navigate','load'], ['stable'], ['extract','parse','check'], ['serialize','write','commit']
];
const round = n => Math.round(n*100)/100;
const sum = list => list.reduce((a,b)=>a+b,0);
const fields = ['path','title','type','area','distanceKm','displayedDate','likes','downloads','favorites'];

export class PageMonitor {
  constructor(now = () => performance.now()) {
    this.now = now;
    this.started = now();
    this.recent = [];
    this.pages = this.records = this.total = this.slowest = 0;
    this.begin(null,'setup');
  }
  begin(page, stage = 'load') {
    this.operation = null;
    this.target = page;
    this.phase = stage;
    this.pageStart = this.since = this.now();
    this.startedAt = new Date().toISOString();
    this.times = {};
    this.checks = 0;
    this.observed = null;
    this.ended = null;
    this.committed = false;
  }
  stage(key) {
    if (this.phase === key || this.ended !== null) return;
    const now = this.now();
    this.times[this.phase] = (this.times[this.phase] ?? 0) + now - this.since;
    this.since = now;
    this.phase = key;
  }
  observe(view, candidate) {
    this.checks++;
    if (view?.context || view?.rows) this.observed = view;
    if (view?.extractMs > 0) {
      const sample = Math.min(view.extractMs, this.now()-this.since);
      // 提取发生在轮询内部，从等待时间扣除，防止重复计时。
      this.since += sample;
      this.times.extract = (this.times.extract ?? 0) + sample;
    }
    if (view?.state !== 'pause') this.stage(candidate ? 'stable' : 'load');
  }
  durations(at) {
    return {...this.times, [this.phase]:(this.times[this.phase] ?? 0)+at-this.since};
  }
  // 在序列化前取样，页面只写一次。等待、稳定、解析三个区间互不重叠。
  pageTiming() {
    const at = this.now();
    const t = this.durations(at);
    return {
      startedAt:this.startedAt, durationMs:round(at-this.pageStart),
      waitMs:round((t.navigate ?? 0)+(t.load ?? 0)),
      stableMs:round(t.stable ?? 0),
      parseMs:round((t.extract ?? 0)+(t.parse ?? 0)+(t.check ?? 0))
    };
  }
  complete(count, saved) {
    const at = this.ended = this.now();
    this.committed = true;
    if (!saved) return; // 断点页只比对，不重复计入速度。
    const ms = at - this.pageStart;
    // 相邻已存页的开始间隔包含限速等待，单页处理耗时仍单独统计。
    this.firstStart ??= this.pageStart;
    if (this.pages) this.interval = (this.pageStart-this.firstStart)/this.pages;
    this.pages++;
    this.records += count;
    this.total += ms;
    this.slowest = Math.max(ms,this.slowest);
    this.recent.push({ms, times:this.durations(at)});
    if (this.recent.length>20) this.recent.shift();
  }
  freeze() {
    this.stopped ??= this.now();
    this.ended ??= this.stopped;
  }
  metrics() {
    const now = this.stopped ?? this.now();
    const at = this.ended ?? now;
    const avg = this.pages ? this.total/this.pages : null;
    return {
      active:now-this.started, ms:at-this.pageStart, times:this.durations(at), avg,
      ppm:this.interval ? 60000/this.interval : null,
      rpm:this.interval ? 60000/this.interval*this.records/this.pages : null,
      recent:this.recent.length ? sum(this.recent.map(p=>p.ms))/this.recent.length : null
    };
  }
  report(error, reason, version, batch, progress) {
    this.freeze();
    const {times,ms} = this.metrics();
    const view = this.observed;
    const missing = {};
    for (const [i,row] of (view?.rows || []).entries()) {
      const gaps = fields.filter(k=>row[k]==null || row[k]==='');
      if (gaps.length) missing[i+1]=gaps;
    }
    // 仅提取插件自身的文件名及行号，不记录绝对路径、网址、原始列表或用户信息。
    const stack = [...String(error.stack || '').matchAll(/(?:panel|collection|reader|monitor)\.js:\d+:\d+/g)]
      .slice(0,8).map(m=>m[0]);
    return {
      at:new Date().toISOString(),version,batch,last:progress?.last ?? null,
      records:progress?.records ?? null, target:this.target,
      stage:stages[this.operation || this.phase], elapsedMs:round(ms),
      timingsMs:Object.fromEntries(Object.entries(times).map(([k,v])=>[stages[k],round(v)])),
      checks:this.checks, ...view?.context, hasNext:view?.hasNext ?? null, missing,
      jsonWritten: this.phase==='commit' || this.committed, checkpointCommitted:this.committed,
      error:error.name,reason,stack
    };
  }
}
