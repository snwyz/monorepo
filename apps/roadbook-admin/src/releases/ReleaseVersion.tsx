export function ReleaseVersion({ id }: { id: string }) {
  const short = id.replace(/^sha256:/, "").slice(0, 12);
  return <code title={id}>{short || "无"}</code>;
}
