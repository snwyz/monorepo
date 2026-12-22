type LoginFormModule = typeof import("./account-login-form");

let ready: LoginFormModule | undefined;
let request: Promise<LoginFormModule> | undefined;

export function cachedLoginForm() {
  return ready;
}

// 仅缓存组件代码。表单挂载后才创建登录上下文、加载 Google SDK。
export function loadLoginForm() {
  request ??= import("./account-login-form").then(loaded => {
    ready = loaded;
    return loaded;
  }, error => {
    request = undefined;
    throw error;
  });
  return request;
}

function canPreload() {
  const { connection } = navigator as Navigator & {
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  return document.visibilityState === "visible" && navigator.onLine &&
    !connection?.saveData && !["slow-2g", "2g", "3g"].includes(connection?.effectiveType ?? "");
}

export function scheduleLoginFormPreload() {
  if (request || !window.requestIdleCallback || !canPreload()) return;

  let timer: number | undefined;
  let idle: number | undefined;
  // 给首屏地图和工作区留出渲染时间。繁忙时不强制执行。
  const afterLoad = () => {
    timer = window.setTimeout(() => {
      idle = window.requestIdleCallback(() => {
        if (canPreload()) void loadLoginForm().catch(() => {
          // 预取失败不打扰游客，下次打开重新请求。
        });
      });
    }, 1000);
  };
  if (document.readyState === "complete") afterLoad();
  else window.addEventListener("load", afterLoad, { once: true });
  return () => {
    window.removeEventListener("load", afterLoad);
    window.clearTimeout(timer);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}
