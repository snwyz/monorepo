import { useEffect, useState } from "react";
import type { cloudClient, HistoryEntry, Link, Saved } from "@/infrastructure/route-plan/cloud-routes";
import styles from "./cloud.module.css";

export function VersionActions({ api, saved, run, onOpen }: {
  api: ReturnType<typeof cloudClient>; saved: Saved;
  run: (task: () => Promise<void>) => Promise<void>; onOpen: (next: Saved) => void;
}) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [before, setBefore] = useState<number | null>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const [moreLinks, setMoreLinks] = useState<string | null>(null);
  const [managing, setManaging] = useState(false);
  const [note, setNote] = useState("");
  const [refresh, setRefresh] = useState(0);
  const { id, version } = saved;
  useEffect(() => {
    let current = true;
    const task = managing ? api.links(id).then(data => { if (current) { setLinks(data.shares); setMoreLinks(data.before); } })
      : api.history(id).then(data => { if (current) { setEntries(data.revisions); setBefore(data.before); } });
    void task.catch(() => { if (current) setNote("读取失败，请返回后重试"); });
    return () => { current = false; };
  }, [api, id, refresh, managing]);
  if (!managing) return <>
    <button onClick={() => { setNote(""); setManaging(true); }}>管理分享链接</button>
    <p>恢复会创建新版本，已发出的分享链接保持不变。</p>
    {note && <small role="status">{note}</small>}
    {entries.map(item => <div key={item.version} className={styles.line}>
      <strong>V{item.version} · {item.name}<small>{new Date(item.createdAt).toLocaleString("zh-CN")}</small></strong>
      {item.version === version ? "当前" : <button onClick={() => {
        if (window.confirm("将 V" + item.version + " 恢复为一个新版本？")) void run(async () => {
          await api.restore(id, version, item.version);
          onOpen(await api.open(id));
        });
      }}>恢复</button>}
    </div>)}
    {before && <button onClick={() => run(async () => {
      const data = await api.history(id, before);
      setEntries([...entries, ...data.revisions]); setBefore(data.before);
    })}>更早版本</button>}
  </>;
  return <>
    <button onClick={() => { setNote(""); setManaging(false); }}>返回历史版本</button>
    <h1>分享链接</h1>
    {note && <small role="status">{note}</small>}
    {!links.length && !note && <p>暂无分享链接</p>}
    {links.map(link => <div className={styles.line} key={link.id}>
      <strong>{saved.content.name}{link.allowFork ? "" : " · 仅查看"}<small>{new Date(link.createdAt).toLocaleString("zh-CN")}</small></strong>
      <button onClick={() => run(async () => {
        if (!window.confirm("撤销 " + new Date(link.createdAt).toLocaleString("zh-CN") + " 的分享链接？链接将立即失效，已保存的路线不受影响。")) return;
        await api.revoke(link.id);
        setLinks(items => items.filter(item => item.id !== link.id));
        setNote("链接已撤销"); setRefresh(n => n + 1);
      })}>撤销链接</button>
    </div>)}
    {moreLinks && <button onClick={() => run(async () => {
      const data = await api.links(id, moreLinks);
      setLinks([...links, ...data.shares]); setMoreLinks(data.before);
    })}>更多分享</button>}
  </>;
}
