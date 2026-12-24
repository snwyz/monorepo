// 由 Chrome 在用户选择的标签页内独立执行，不依赖插件窗口中的变量。
export function inspectList(action, expected, links = []) {
  const visible = node => node.getClientRects().length > 0 &&
    getComputedStyle(node).visibility !== 'hidden';
  const text = el => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();
  const context = {};
  const pause = (reason, intervention=false) => ({ state:'pause', reason, intervention, context });
  const blocked = /访问受限|访问过于频繁|访问频繁|请求过于频繁|操作过于频繁|禁止访问|拒绝访问|请先登录|登录后查看|Too Many Requests|Access Denied/i;
  const verify = /验证码|人机验证|安全验证|滑动验证|拖动滑块|完成验证|点击验证|请验证|请完成安全检查|captcha/i;
  const notices = (document.title + '\n' + (document.body?.innerText || '')).split('\n');
  const challenges = document.querySelectorAll('iframe,[role="dialog"],[id*="captcha" i],[class*="captcha" i]');
  if (notices.some(line => blocked.test(line))) return pause('权限或访问限制，已停止。请先核查访问条件',true);
  if (notices.some(line => verify.test(line)) || [...challenges].some(el => visible(el) &&
    verify.test([el.id, el.className, el.title, el.getAttribute('src'), text(el)].join(' ')))) {
    return {...pause('检测到验证，请在原标签页手动完成后再继续',true),
      captchaDetectedAt:new Date().toISOString()};
  }
  const match = location.pathname.match(/^\/track\/list-----21308-([1-9]\d*)\.htm$/);
  if (location.origin !== 'https://www.2bulu.com' || !match || location.search) {
    return pause('请打开四川省列表，类型和长度均为全部，按综合排名排序');
  }
  const wait = { state: 'loading', context };
  const box = document.querySelector('.track_search_result');
  const page = Number(text(box?.querySelector('.pages .current')));
  context.urlPage = Number(match[1]);
  context.domPage = page || null;
  context.listFound = !!box;
  if (!box || !page || context.urlPage !== page) return wait;
  const selected = name => text(document.querySelector('.' + name + ' .on'));
  const filters = {type:selected('trackType'),length:selected('mileage'),province:selected('province'),
    city:selected('city'),sort:selected('sortType').replace(/[|\s]/g, '')};
  context.filters = filters;
  if (filters.type !== '全部' || filters.length !== '全部' ||
      filters.province !== '四川' || !['', '全部'].includes(filters.city) ||
      filters.sort !== '综合排名') {
    return pause('筛选条件变了，请恢复四川省、全部类型、全部长度、综合排名');
  }
  const pager = [...box.querySelectorAll('.pages > *')];
  const next = pager.find(el => text(el) === '下一页');
  const canNext = next?.tagName === 'A' && visible(next) &&
    next.getAttribute('aria-disabled') !== 'true' && !next.classList.contains('disabled');
  if (!canNext && (!next || pager.some(el => Number(text(el)) > page))) {
    return pause('无法确认末页，请检查分页栏');
  }
  const cards = [...box.querySelectorAll(':scope > .guiji_discription')];
  context.cards = cards.length;
  if (!cards.length || cards.length < 10 && canNext) return wait;
  if (cards.length > 10) return pause('每页条数发生变化，请检查列表');
  const readCount = (card, selector, label) => {
    const s = text(card.querySelector(selector)).replace(/[,，\s]/g, '');
    const n = s.match(/^([^\d(（]+)[(（](\d+)[)）]$/);
    return n && n[1] === label ? Number(n[2]) : null;
  };
  const extractStart = performance.now();
  const rows = cards.map(card => {
    const title = card.querySelector('.guiji_name');
    const link = card.querySelector('a[href*="/track/t-"]');
    const raw = text(title);
    const activity = raw.match(/^【([^】]+)】/);
    const official = !!title?.querySelector('.official_track_label');
    const name = raw.slice(activity?.[0].length ?? 0).trim();
    const area = text(card.querySelector('li:nth-child(2):not(:has(.s3,.s4,.s5))'));
    const date = text(card.querySelector('li:first-child')).match(/\b\d{4}-\d{2}-\d{2}\b/);
    const km = text(card.querySelector('.s1')).match(/^([\d.]+)\s*km$/i);
    return {
      path: link?.pathname?.startsWith('/track/t-') ? link.pathname : null,
      type: activity?.[1]?.trim() || null, official,
      title: official ? name.replace(/^官方\s*/, '') : name, area,
      distanceKm: km ? Number(km[1]) : null, displayedDate: date?.[0] || null,
      likes: readCount(card, '.s3', '赞'), downloads: readCount(card, '.s4', '下载'),
      favorites: readCount(card, '.s5', '收藏')
    };
  });
  // 单条可选字段缺失不代表整页仍在加载。整页空壳仍需等待。
  if (rows.every(r => !r.path && !r.title)) return wait;
  if (action === 'advance') {
    if (!canNext || expected !== page || links.length !== rows.length ||
        rows.some((r,i) => r.path !== links[i])) return pause('页面在保存后发生变化，未翻页');
    next.click();
    return { state: 'clicked' };
  }
  return { state: 'ready', page, rows, hasNext: !!canNext, context,
    extractMs:performance.now()-extractStart };
}
