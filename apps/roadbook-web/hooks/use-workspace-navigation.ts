"use client";

import { useEffect, useEffectEvent, useRef } from "react";

// 浏览器只保存任务层级，不把账号、地点和分享明文写入历史状态。
export function useWorkspaceNavigation(depth: number, back: () => void) {
  const previous = useRef(0);
  const restoring = useRef(false);
  const goBack = useEffectEvent(back);
  useEffect(() => {
    const pop = (event: PopStateEvent) => {
      if (restoring.current) { restoring.current = false; return; }
      if (!previous.current || (event.state?.roadbookDepth ?? 0) >= previous.current) return;
      previous.current--;
      goBack();
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  }, []);
  useEffect(() => {
    if (depth > previous.current) {
      for (let i = previous.current + 1; i <= depth; i++) {
        window.history.pushState({ roadbookDepth: i }, "", location.href);
      }
    } else if (depth < previous.current && window.history.state?.roadbookDepth === previous.current) {
      restoring.current = true;
      window.history.go(depth - previous.current);
    }
    previous.current = depth;
  }, [depth]);
}
