"use client";

import { ActionContent } from "@/components/ui/mobius-loader";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import Image from "next/image";

import { RoadbookMark } from "@/components/branding/roadbook-mark";
import { CloseIcon } from "@/components/ui/icons";
import type { FeaturedDrivingRoute } from "@/domain/featured-driving-route/model";

interface FeaturedRoutePreviewDialogProps {
  route: FeaturedDrivingRoute;
  inline?: boolean;
  onClose: () => void;
  onLoad: (signal: AbortSignal) => void | Promise<void>;
}

export function FeaturedRoutePreviewDialog({
  route,
  inline = false,
  onClose,
  onLoad,
}: FeaturedRoutePreviewDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");

  const request = useRef<AbortController | null>(null);
  useLayoutEffect(() => () => request.current?.abort(), []);
  const close = useCallback(() => {
    request.current?.abort();
    onClose();
  }, [onClose]);

  const loadRoute = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    setLoadError("");
    try {
      await onLoad(controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      request.current = null;
      setLoadError(error instanceof Error ? error.message : "热门路线加载失败");
      setLoading(false);
    }
  };

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    const focusable = dialog?.querySelectorAll<HTMLElement>(
      "button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex='-1'])",
    );
    focusable?.[0]?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (inline || event.key !== "Tab" || !focusable?.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previous?.focus();
    };
  }, [inline, close]);

  return (
    <div className={`featured-preview-layer${inline ? " is-inline" : ""}`}>
      <button
        type="button"
        className="featured-preview-layer__backdrop"
        aria-label="关闭热门路线预览"
        onClick={close}
      />
      <div
        ref={dialogRef}
        data-glass={inline ? "desktop" : "overlay"} className="featured-preview-dialog"
        role="dialog"
        aria-modal={inline ? undefined : true}
        aria-labelledby="featured-preview-title"
        aria-describedby="featured-preview-description"
      >
        <button
          type="button"
          className="featured-preview-dialog__close"
          aria-label={inline ? "返回搜索" : "关闭路线预览"}
          title={loading ? "取消加载并返回搜索" : undefined}
          onClick={close}
        >
          <CloseIcon />
        </button>
        <div className="featured-preview-dialog__visual">
          <Image
            src={route.previewImageSrc}
            alt=""
            width={264}
            height={264}
            loading="lazy"
            unoptimized
          />
        </div>
        <div className="featured-preview-dialog__body">
          <span className="featured-preview-dialog__eyebrow">
            <RoadbookMark />
            {route.eyebrow}
          </span>
          <h2 id="featured-preview-title">{route.name}</h2>
          <p id="featured-preview-description">{route.description}</p>
          <div className="featured-preview-dialog__roads" aria-label="包含国道">
            {route.roadCodes.map((code) => <span key={code}>{code}</span>)}
          </div>
          <p className="featured-preview-dialog__notice">{route.dataNotice}</p>
          {loadError ? (
            <p className="featured-preview-dialog__error" role="alert">{loadError}</p>
          ) : null}
          <button
            type="button"
            className="featured-preview-dialog__load"
            disabled={loading}
            aria-busy={loading}
            aria-label={loading ? "正在加载路线" : undefined}
            onClick={() => void loadRoute()}
          >
            <ActionContent pending={loading}>在地图中查看</ActionContent>
          </button>
        </div>
      </div>
    </div>
  );
}
