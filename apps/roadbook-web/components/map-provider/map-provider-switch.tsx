"use client";

import type { WebMapProvider } from "@roadbook/map/web";

import { LayersIcon } from "@/components/ui/icons";
import { useState } from "react";

interface MapProviderSwitchProps {
  provider: WebMapProvider;
  loading: boolean;
  onProviderChange?: (provider: WebMapProvider) => void;
}

export function MapProviderSwitch({
  provider,
  loading,
  onProviderChange,
}: MapProviderSwitchProps) {
  const [expanded, setExpanded] = useState(false);
  const name = provider === "amap" ? "高德地图" : "腾讯地图";

  if (!onProviderChange) {
    return (
      <span className="map-provider-switch__trigger" role="img" aria-label={name} title={name}>
        <LayersIcon />
      </span>
    );
  }

  const chooseProvider = (nextProvider: WebMapProvider) => {
    if (nextProvider !== provider) onProviderChange(nextProvider);
    setExpanded(false);
  };

  return (
    <section className={`map-provider-switch${expanded ? " is-expanded" : ""}`} aria-label="地图供应商">
      <div className="map-provider-switch__compact">
        {expanded ? (
          <div data-glass="surface" className="map-provider-switch__options" role="group" aria-label="选择地图供应商">
            {(["amap", "tencent"] as const).map((option) => (
              <button
                type="button"
                key={option}
                disabled={loading}
                aria-pressed={provider === option}
                className={provider === option ? "is-active" : undefined}
                onClick={() => chooseProvider(option)}
              >
                {option === "amap" ? "高德" : "腾讯"}
              </button>
            ))}
          </div>
        ) : null}
        <button
          type="button"
          className="map-provider-switch__trigger"
          disabled={loading}
          aria-expanded={expanded}
          aria-label={`${name}，${expanded ? "收起" : "展开"}地图切换`}
          title="切换地图"
          onClick={() => setExpanded((value) => !value)}
        >
          <LayersIcon />
        </button>
      </div>
    </section>
  );
}
