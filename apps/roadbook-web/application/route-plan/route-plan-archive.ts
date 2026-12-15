import { copyArchivedPlans, parseRoutePlanArchive, serializeRoutePlanArchive } from "@/domain/route-planning/route-plan-archive";
import type { RoutePlan } from "@/domain/route-planning/model";
interface ArchiveRepository { readArchivePlans(): RoutePlan[]; importPlanCopies(plans: RoutePlan[]): void }
export function exportLocalRoutes(repository: ArchiveRepository) { return serializeRoutePlanArchive(repository.readArchivePlans()); }
export function importLocalRoutes(repository: ArchiveRepository, source: string, newId: () => string) {
  const archive = parseRoutePlanArchive(source);
  const copies = copyArchivedPlans(archive.plans, newId);
  repository.importPlanCopies(copies);
  return copies.length;
}
