import { Pause, Play } from "lucide-react";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import styles from "./route-share.module.css";

export function SharedRouteCover() {
  const cover = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const element = cover.current;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (!ready || failed || !element || connection?.saveData || !window.IntersectionObserver) return;

    const motion = window.matchMedia("(prefers-reduced-motion: no-preference)");
    let inView = false;
    const update = () => setVisible(inView && motion.matches && !document.hidden);
    const observer = new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting;
      update();
    });
    observer.observe(element);
    motion.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [ready, failed]);

  return (
    <div ref={cover} className={styles.cover}>
      <div className={styles.artwork}>
        <Image src="/shared-route-mobius.webp" width={576} height={256} alt="" unoptimized
          loading="eager" fetchPriority="high" onLoad={() => setReady(true)} />
        {visible && !failed && !paused && (
          <Image src="/shared-route-mobius.gif" width={576} height={256} alt="" unoptimized
            fetchPriority="low" onError={() => setFailed(true)} />
        )}
      </div>
      {visible && !failed && (
        <button type="button" className={styles.playback} data-paused={paused} onClick={() => setPaused(!paused)}
          aria-label={paused ? "播放封面动效" : "暂停封面动效"}>
          {paused ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}
