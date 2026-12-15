import { ROUTE_ARCHIVE_MAX_BYTES } from "@/domain/route-planning/route-plan-archive";
export async function readRouteArchiveFile(file: File) {
  if (file.size > ROUTE_ARCHIVE_MAX_BYTES) throw new Error("备份文件不能超过 5 MB");
  return file.text();
}
export function downloadRouteArchive(source: string) {
  const url = URL.createObjectURL(new Blob([source], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url; link.download = `roadbook-routes-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
