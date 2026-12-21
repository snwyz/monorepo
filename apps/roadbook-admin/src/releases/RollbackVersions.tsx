import { Button, Table } from "antd";
import { RotateCcw } from "lucide-react";
import { time } from "../shell/session";
import type { Version } from "./contracts";
import { ReleaseVersion } from "./ReleaseVersion";

export function RollbackVersions({
  versions,
  disabled,
  onPrepare,
}: {
  versions: Version[];
  disabled: boolean;
  onPrepare?: (image: string) => void;
}) {
  return (
    <section
      className="surface release-panel"
      aria-labelledby="rollback-versions"
    >
      <h2 id="rollback-versions">可回滚版本</h2>
      <Table<Version>
        rowKey="image"
        dataSource={versions}
        size="middle"
        tableLayout="fixed"
        scroll={{ x: 640 }}
        pagination={{
          pageSize: 10,
          hideOnSinglePage: true,
          showSizeChanger: false,
        }}
        locale={{ emptyText: "暂无其他版本。首次发布时会记录当前健康镜像。" }}
        columns={[
          {
            title: "镜像 ID",
            render: (_, v) => <ReleaseVersion id={v.image} />,
          },
          {
            title: "Git 提交",
            render: (_, v) =>
              v.revision ? <ReleaseVersion id={v.revision} /> : "接入前版本",
          },
          { title: "启用时间", width: 180, render: (_, v) => time(v.at) },
          ...(onPrepare
            ? [
                {
                  title: "操作",
                  width: 132,
                  align: "center" as const,
                  fixed: "right" as const,
                  render: (_: unknown, v: Version) => (
                    <Button
                      type="link"
                      danger
                      icon={<RotateCcw size={15} />}
                      disabled={disabled}
                      onClick={() => onPrepare(v.image)}
                    >
                      回滚到此版本
                    </Button>
                  ),
                },
              ]
            : []),
        ]}
      />
    </section>
  );
}
