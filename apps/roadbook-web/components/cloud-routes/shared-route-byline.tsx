import { RouteAvatar } from "@/components/identity-access/route-avatar";
import styles from "./route-share.module.css";

export function SharedRouteByline({ sharerAlias }: { sharerAlias?: string }) {
  if (!sharerAlias) return null;
  return (
    <p className={styles.sharer}>
      <RouteAvatar seedKey={sharerAlias} />
      <bdi>{sharerAlias}</bdi>分享
    </p>
  );
}
