"use client";

import { useEffect, useState } from "react";
import type { DrivingRoute, WebMapAdapter } from "@roadbook/map/web";
import type { Preview } from "@/infrastructure/route-plan/cloud-routes";

// 分享只读计算不向私人会话发布结果。每次重试都要经过服务端校验。
export function useCloudTrajectory(preview: Preview | undefined, token: string | null,
  adapter: WebMapAdapter | null, onDenied: (status: number) => void) {
  const [result, setResult] = useState<{ preview: Preview; route?: DrivingRoute }>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!adapter || !preview || !token) return;
    const controller = new AbortController();
    const { signal } = controller;
    const content = preview.content;
    const timer = setTimeout(() => {
      void adapter.calculateRoute(content.controlPoints, content.strategy, content.scope, content.legTravelModes ?? {},
        signal, token, { planId: "preview", onDenied: status => { if (!signal.aborted) onDenied(status); } })
        .then(route => { if (!signal.aborted) setResult({ preview, route }); })
        .catch(() => { if (!signal.aborted) setResult({ preview }); });
    }, 400);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [adapter, preview, retry, token, onDenied]);
  if (result && result.preview !== preview) setResult(undefined);
  const route = result?.preview === preview ? result?.route ?? null : null;
  return { route, pending: Boolean(preview && !result), error: Boolean(result && !route),
    retry: () => { setResult(undefined); setRetry(n => n + 1); } };
}
