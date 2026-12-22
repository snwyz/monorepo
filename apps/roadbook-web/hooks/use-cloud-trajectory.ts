"use client";

import { useEffect, useState } from "react";
import type { DrivingRoute, DrivingRouteLeg, RouteLegCache, WebMapAdapter } from "@roadbook/map/web";
import type { Preview } from "@/infrastructure/route-plan/cloud-routes";

type Trajectory = { preview: Preview; route?: DrivingRoute; partialLegs?: DrivingRouteLeg[]; error?: boolean };

// 只有重新校验成功的快照可以读取当前分享会话的路段。
export function useCloudTrajectory(preview: Preview | undefined, token: string | null,
  adapter: WebMapAdapter | null, onDenied: (status: number) => void, sharedCache: RouteLegCache, unavailable: boolean) {
  const [result, setResult] = useState<Trajectory>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!adapter || !preview || !token) return;
    const controller = new AbortController();
    const { signal } = controller;
    const content = preview.content;
    void adapter.calculateRoute(content.controlPoints, content.strategy, content.scope, content.legTravelModes ?? {},
      signal, token, {
        planId: String(preview.version), sharedCache,
        onDenied: status => {
          if (signal.aborted) return;
          controller.abort();
          onDenied(status);
        },
        onProgress: partialLegs => {
          if (!signal.aborted) setResult({ preview, partialLegs });
        },
      })
      .then(route => { if (!signal.aborted) setResult({ preview, route }); })
      .catch(() => {
        if (signal.aborted) return;
        controller.abort();
        setResult(current => ({ preview, error: true, partialLegs: current?.preview === preview ? current.partialLegs : undefined }));
      });
    return () => controller.abort();
  }, [adapter, preview, retry, token, onDenied, sharedCache]);
  if (result && result.preview !== preview) setResult(undefined);
  const current = result?.preview === preview ? result : undefined;
  const route = current?.route ?? null;
  const error = Boolean(current?.error);
  return { route, partialLegs: current?.partialLegs, pending: Boolean(preview && !route && !error && !unavailable),
    error, unavailable, retry: () => { setResult(undefined); setRetry(n => n + 1); } };
}
