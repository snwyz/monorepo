import styles from "./account-entry.module.css";

// 用账号标识生成稳定的抽象折线，不读取用户的地点或路线记录。
export function RouteAvatar({ accountId }: { accountId: string }) {
  let seed = 0;
  for (const char of accountId) seed = (Math.imul(seed, 31) + char.charCodeAt(0)) >>> 0;
  const start = 19 + seed % 3;
  const end = 7 + (seed >>> 4) % 3;
  const firstBend = 9 + (seed >>> 8) % 4;
  const secondBend = 15 + (seed >>> 12) % 4;

  return (
    <svg className={styles.avatar} aria-hidden="true" viewBox="0 0 28 28" fill="none"
      stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
      <path d={`M7 ${start} L11 ${firstBend} L17 ${secondBend} L21 ${end}`} />
      <circle cx="7" cy={start} r="1.8" fill="white" />
      <circle cx="21" cy={end} r="1.8" fill="white" />
    </svg>
  );
}
