import { useRef, useState } from "react";
import { parseRoutePlanArchive } from "@/domain/route-planning/route-plan-archive";
import { downloadRouteArchive, readRouteArchiveFile } from "@/infrastructure/route-plan/route-plan-archive-file";
export function useRoutePlanArchive(onExport: () => Promise<string>, onImport: (source: string) => Promise<number>) {
  const [candidate, setCandidate] = useState<{ source: string; count: number } | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const selection = useRef(0);
  const fail = (error: unknown) => setMessage(error instanceof Error ? error.message : "操作失败，请检查浏览器可用空间后重试");
  return { candidate, message, busy,
    async select(file: File | undefined) {
      const version = ++selection.current; setCandidate(null); setMessage("");
      if (!file) return;
      try {
        const source = await readRouteArchiveFile(file); const archive = parseRoutePlanArchive(source);
        if (version !== selection.current) return;
        setCandidate({ source, count: archive.plans.length }); setMessage(`已识别 ${archive.plans.length} 条路线，确认后保存为新副本。`);
      } catch (error) { if (version === selection.current) fail(error); }
    },
    async exportRoutes() {
      setBusy(true);
      try { downloadRouteArchive(await onExport()); setMessage("备份下载已发起，请妥善保存文件。"); } catch (error) { fail(error); } finally { setBusy(false); }
    },
    async importRoutes() {
      if (!candidate || busy) return; setBusy(true);
      try { const count = await onImport(candidate.source); setCandidate(null); setMessage(`已保存 ${count} 条新副本，请从路线目录主动加载。`); } catch (error) { fail(error); } finally { setBusy(false); }
    },
  };
}
