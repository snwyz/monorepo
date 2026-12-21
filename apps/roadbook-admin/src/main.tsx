import { createRoot } from "react-dom/client";
import { App, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import { Console } from "./shell/Console";
import "./style.css";
import "./shell/directory.css";

// 清理旧版入口留下的链接片段及登录信息。
if (location.hash) history.replaceState(null, "", "/");
sessionStorage.removeItem("admin");
createRoot(document.getElementById("root")!).render(
  <ConfigProvider
    locale={zhCN}
    theme={{
      token: {
        colorPrimary: "#007968",
        colorInfo: "#007968",
        borderRadius: 8,
        colorText: "#172628",
        colorBorder: "#dbe2e6",
        colorTextSecondary: "#5d6b73",
        colorTextPlaceholder: "#687680",
        colorSuccess: "#087e69",
        colorSuccessText: "#076754",
        colorSuccessBg: "#e6f4f0",
        colorBorderSecondary: "#e2e7eb",
        fontFamily: "inherit",
        controlHeight: 38,
      },
      components: {
        Table: { headerBg: "#f5f8f8", headerColor: "#506065", rowHoverBg: "#f2f9f7" },
        Button: { primaryShadow: "none", defaultShadow: "none" },
      },
    }}
  >
    <App>
      <Console />
    </App>
  </ConfigProvider>,
);
