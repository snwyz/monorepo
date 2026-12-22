import type { ComponentProps } from "react";

/** 统一原生容器的焦点样式，打开模式和焦点去向由业务决定。 */
export function NativeDialog(props: ComponentProps<"dialog">) {
  return <dialog {...props} data-slot="native-dialog" />;
}
