"use client";
import { useEffect, useRef, useState } from "react";
import { isImportedRouteVerificationPreview, type ImportedRouteVerificationPreview } from "@/domain/route-import/verification-preview";
import { createVerificationMap } from "@/infrastructure/route-import/create-verification-map";

export function useRouteImportVerification() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<Awaited<ReturnType<typeof createVerificationMap>> | null>(null);
  const [data, setData] = useState<ImportedRouteVerificationPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      setError("读取路线超时，请刷新重试");
      controller.abort();
    }, 12000);
    void fetch("/api/route-import/verification", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("验证数据尚未准备好");
        const result: unknown = await response.json();
        if (!isImportedRouteVerificationPreview(result)) throw new Error("验证数据不完整");
        if (!controller.signal.aborted) setData(result);
      }).catch((reason) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "读取验证数据失败"); })
      .finally(() => window.clearTimeout(timeout));
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, []);
  useEffect(() => {
    if (!data || !containerRef.current) return;
    let disposed = false;
    void createVerificationMap(containerRef.current, data, (id) => {
      if (!disposed) { setSelectedId(id); mapRef.current?.focusVisit(id); }
    }, () => { if (!disposed) setReady(true); }).then((map) => {
      if (disposed) map.destroy(); else mapRef.current = map;
    }).catch(() => { if (!disposed) setError("地图加载失败，请刷新重试"); });
    return () => { disposed = true; mapRef.current?.destroy(); mapRef.current = null; };
  }, [data]);
  return { containerRef, data, error, ready, selectedId,
    focusVisit(id: string) { setSelectedId(id); mapRef.current?.focusVisit(id); },
    fitRoute() { mapRef.current?.fit(); setSelectedId(null); },
  };
}
