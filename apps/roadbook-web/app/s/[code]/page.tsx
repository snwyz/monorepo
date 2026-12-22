import { WorkspacePage } from "../../workspace-page";

// 服务端只输出分享封面，浏览器解析分享码并校验访问权限。
export default function SharedRoutePage() {
  return <WorkspacePage shared />;
}
