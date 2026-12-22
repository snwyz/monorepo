import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";
import styles from "./mobius-loader.module.css";

const loop = "M18 9C13 3 11 2 8 2a7 7 0 0 0 0 14c3 0 5-1 10-7S25 2 28 2a7 7 0 0 1 0 14c-3 0-5-1-10-7Z";

type MobiusLoaderProps = Omit<ComponentProps<"svg">, "size" | "children"> & {
  size?: "sm" | "md" | "lg";
};

export function MobiusLoader({ size = "md", className, ...props }: MobiusLoaderProps) {
  return (
    <svg
      data-slot="spinner"
      data-size={size}
      className={cn(styles.loop, className)}
      viewBox="0 0 36 18"
      aria-hidden="true"
      {...props}
    >
      <path d={loop} stroke="#8ad6be" />
      <path d={loop} pathLength="100" />
    </svg>
  );
}

/** 保留原按钮内容的占位，短请求完成时不闪烁。 */
export function ActionContent({ pending, children }: { pending: boolean; children: ReactNode }) {
  if (!pending) return children;
  return (
    <span className={styles.action}>
      <span className={styles.label}>{children}</span>
      <MobiusLoader size="sm" />
    </span>
  );
}
