import { useEffect, useState } from "react";
import type { cloudClient, HistoryEntry, Link, Saved } from "@/infrastructure/route-plan/cloud-routes";
import styles from "./cloud.module.css";

export function VersionActions({ page, api, saved, run, onOpen, isCurrent }: {
  isCurrent?: () => boolean;
  page: "history" | "share"; api: ReturnType<typeof cloudClient>; saved: Saved;
  run: (task: () => Promise<void>) => Promise<void>; onOpen: (next: Saved) => void;
}) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [before, setBefore] = useState<number | null>(null);
  const [links, setLinks] = useState<Link[]>([]);
  const [moreLinks, setMoreLinks] = useState<string | null>(null);
  const [allow, setAllow] = useState(true);
  const [generated, setGenerated] = useState<{ id: string; url: string }>();
  const [note, setNote] = useState("");
  const [refresh, setRefresh] = useState(0);
  const { id, version } = saved;
  useEffect(() => {
    let current = true;
    const task = page === "share" ? api.links(id).then(data => { if (current) { setLinks(data.shares); setMoreLinks(data.before); } })
      : api.history(id).then(data => { if (current) { setEntries(data.revisions); setBefore(data.before); } });
    void task.catch(() => { if (current) setNote("读取失败，请返回后重试"); });
    return () => { current = false; };
  }, [api, id, refresh, page]);
  if (page === "history") return <>
    <h1>历史版本</h1><p>恢复会创建新版本，已发出的分享链接保持不变。</p>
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
    <h1>分享版本 V{version}</h1>
    <p>持有链接的人登录后可查看本版的地点和地址。道路会重新计算，可能发生变化。请先确认没有不想公开的位置。</p>
    {saved.content.controlPoints.length >= 2 ? <>
      <label><input type="checkbox" checked={allow} onChange={e => setAllow(e.target.checked)} /> 允许他人保存独立副本</label>
      <button className={styles.primary} onClick={() => run(async () => {
        if (isCurrent && !isCurrent()) throw new Error("路线已变化，请返回后重新确认分享版本");
        const result = await api.share(id, version, allow);
        if (!result.token || !result.shareId) throw new Error("未获取到分享链接");
        setGenerated({ id: result.shareId, url: location.origin + "/?r=" + result.token });
        setNote(""); setRefresh(n => n + 1);
      })}>生成分享链接</button>
    </> : <p>请至少保存两个地点再生成链接。</p>}
    {generated && <div className={styles.line}>
      <input aria-label="分享链接" readOnly value={generated.url} onFocus={e => e.target.select()} />
      <button onClick={async () => {
        try { await navigator.clipboard.writeText(generated.url); setNote("链接已复制"); }
        catch { setNote("请选中链接手动复制"); }
      }}>复制</button>
    </div>}
    {note && <small role="status">{note}</small>}
    <p>取消分享后链接立即失效，已经保存的副本仍会保留。</p>
    {links.map(link => <div className={styles.line} key={link.id}>
      <strong>V{link.version} · {link.allowFork ? "可保存" : "仅查看"}<small>{new Date(link.createdAt).toLocaleString("zh-CN")}</small></strong>
      <button onClick={() => run(async () => {
        if (!window.confirm("撤销 V" + link.version + " 于 " + new Date(link.createdAt).toLocaleString("zh-CN") + " 生成的这条链接？已保存的副本不受影响。")) return;
        await api.revoke(link.id);
        if (generated?.id === link.id) setGenerated(undefined);
        setNote("已取消分享"); setRefresh(n => n + 1);
      })}>取消分享</button>
    </div>)}
    {moreLinks && <button onClick={() => run(async () => {
      const data = await api.links(id, moreLinks);
      setLinks([...links, ...data.shares]); setMoreLinks(data.before);
    })}>更多分享</button>}
  </>;
}
