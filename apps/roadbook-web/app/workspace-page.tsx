import { amapSdkUrl } from "@roadbook/map/web";
import { RoutePlanningWorkspace } from "@/components/route-planning/route-planning-workspace";

export function WorkspacePage({ shared = false }: { shared?: boolean }) {
  const key = process.env.NEXT_PUBLIC_AMAP_KEY?.trim();
  return (
    <>
      {key && <link rel="preload" as="script" href={amapSdkUrl(key)} />}
      <RoutePlanningWorkspace initialShare={shared} />
    </>
  );
}
