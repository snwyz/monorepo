"use client";
import { useId } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useRoutePlanArchive } from "@/hooks/use-route-plan-archive";
interface Props { onRestoreFocus(): void; onClose(): void; onExport(): Promise<string>; onImport(source: string): Promise<number> }
export function RoutePlanArchiveDialog({ onClose, onExport, onImport, onRestoreFocus }: Props) {
  const id = useId(); const archive = useRoutePlanArchive(onExport, onImport);
  return <AlertDialog open onOpenChange={open => { if (!open && !archive.busy) onClose(); }}>
    <AlertDialogContent onCloseAutoFocus={event => { event.preventDefault(); onRestoreFocus(); }}>
      <AlertDialogHeader><AlertDialogTitle>本机路线备份</AlertDialogTitle><AlertDialogDescription>备份包含路线名称和精确地点，请妥善保管。恢复仅保存在当前浏览器，作为新副本加入，不覆盖现有路线。</AlertDialogDescription></AlertDialogHeader>
      <Button type="button" disabled={archive.busy} onClick={() => void archive.exportRoutes()}>导出全部本机路线</Button>
      <label htmlFor={id}>选择 Roadbook 备份文件（最多 5 MB）</label>
      <input id={id} type="file" accept=".json,application/json" disabled={archive.busy} onChange={event => void archive.select(event.currentTarget.files?.[0])} />
      <p role="status" aria-live="polite" className="min-h-16 text-sm">{archive.message || "选择备份后可预览路线数量。"}</p>
      <AlertDialogFooter><AlertDialogCancel disabled={archive.busy}>关闭</AlertDialogCancel><Button type="button" disabled={archive.busy || !archive.candidate?.count} onClick={() => void archive.importRoutes()}>{archive.busy ? "处理中…" : "确认导入副本"}</Button></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}
