import { Button, Input, InputNumber, Select, Tooltip } from "antd";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { modes, type DraftPoint as Point } from "../contracts";
export function PointEditor({
  points,
  change,
  round,
}: {
  points: Point[];
  change: (points: Point[]) => void;
  round: boolean;
}) {
  function patch(index: number, update: Partial<Point>) {
    change(points.map((p, i) => (i === index ? { ...p, ...update } : p)));
  }
  function move(i: number, delta: number) {
    const copy = points.slice();
    copy.splice(i + delta, 0, ...copy.splice(i, 1));
    change(copy);
  }
  return (
    <section>
      <div className="between">
        <h3>控制点 · {points.length} / 20</h3>
        <Button
          size="small"
          icon={<Plus size={15} />}
          disabled={points.length >= 20}
          onClick={() =>
            change([
              ...points,
              {
                id: crypto.randomUUID(),
                name: "",
                address: "",
                latitude: null,
                longitude: null,
                mode: "driving",
              },
            ])
          }
        >
          新增控制点
        </Button>
      </div>
      <p className="muted">坐标系 GCJ-02，交通方式随起点移动，适用于到下一点的路段。</p>
      {points.map((point, i) => (
        <div key={point.id} className="point">
          <div className="inline">
            <span className="index">{i + 1}</span>
            <Input
              aria-label={"控制点 " + (i + 1)}
              value={point.name}
              placeholder="地点名称"
              maxLength={200}
              onChange={(e) => patch(i, { name: e.target.value })}
            />
            <Tooltip title="上移">
              <Button
                aria-label="上移"
                disabled={!i}
                icon={<ArrowUp size={15} />}
                onClick={() => move(i, -1)}
              />
            </Tooltip>
            <Tooltip title="下移">
              <Button
                aria-label="下移"
                disabled={i === points.length - 1}
                icon={<ArrowDown size={15} />}
                onClick={() => move(i, 1)}
              />
            </Tooltip>
            <Button
              danger
              aria-label="移除控制点"
              disabled={points.length <= 2}
              icon={<Trash2 size={15} />}
              onClick={() => change(points.filter((_, j) => i !== j))}
            />
          </div>
          <Input
            placeholder="详细地址"
            aria-label="详细地址"
            value={point.address}
            maxLength={1000}
            onChange={(e) => patch(i, { address: e.target.value })}
          />
          <div className="coordinates">
            {(["longitude", "latitude"] as const).map((k) => (
              <InputNumber
                key={k}
                aria-label={k === "latitude" ? "纬度" : "经度"}
                prefix={k === "latitude" ? "纬度" : "经度"}
                precision={6}
                controls={false}
                value={point[k]}
                onChange={(v) => patch(i, { [k]: v })}
              />
            ))}
            {(round || i < points.length - 1) && (
              <Select
                value={point.mode}
                aria-label="交通方式"
                onChange={(mode) => patch(i, { mode })}
                options={Object.entries(modes).map(([value, label]) => ({ label, value }))}
              />
            )}
          </div>
        </div>
      ))}
    </section>
  );
}
