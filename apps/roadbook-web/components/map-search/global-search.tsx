"use client";

import { MobiusLoader } from "@/components/ui/mobius-loader";
import type { PlaceCandidate } from "@roadbook/map/web";
import Image from "next/image";
import { ChevronRight } from "lucide-react";
import { createPortal, flushSync } from "react-dom";
import {
  lazy,
  Suspense,
  useCallback,
  useImperativeHandle,
  type ReactNode,
  type Ref,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";

import { RoadbookMark } from "@/components/branding/roadbook-mark";
import {
  CloseIcon,
  FilledLocationIcon,
  SearchIcon,
} from "@/components/ui/icons";
import type {
  FeaturedDrivingRoute,
  FeaturedRouteCategory,
} from "@/domain/featured-driving-route/model";
import { LocalSearchHistoryRepository } from "@/infrastructure/map-search/local-search-history-repository";
import "./global-search.css";

const FeaturedRoutePreviewDialog = lazy(() =>
  import("@/components/featured-driving-route/featured-route-preview-dialog").then(
    (module) => ({ default: module.FeaturedRoutePreviewDialog }),
  ),
);

type GlobalSearchState = "closed" | "discovering" | "filtering" | "preview-dialog";
type PlaceSearchStatus = "idle" | "loading" | "empty" | "failed" | "unavailable";

export interface GlobalSearchHandle {
  open: () => void;
  close: () => void;
  preview: (item: PlaceCandidate) => void;
}

interface GlobalSearchProps {
  ref?: Ref<GlobalSearchHandle>;
  toolbarAction: ReactNode;
  catalog?: { id: string; name: string }[];
  onOpenPlan?: (id: string) => Promise<boolean>;
  onCandidate?: (candidate: PlaceCandidate | null) => void;
  confirmLabel?: string;
  onResults?: (items: PlaceCandidate[]) => void;
  insertionLabel?: string;
  onClose?: () => void;
  onOpenChange?: (open: boolean) => void;
  onPreviewChange?: (open: boolean) => void;
  placeholder: string;
  placeSearchDisabled?: boolean;
  placeSearchDisabledReason?: string;
  featuredRoutes: FeaturedDrivingRoute[];
  categories: FeaturedRouteCategory[];
  onSearchPlaces: (keyword: string) => Promise<PlaceCandidate[]>;
  onSelectPlace: (candidate: PlaceCandidate) => void | Promise<void>;
  onLoadFeaturedRoute: (route: FeaturedDrivingRoute, signal: AbortSignal) => void | Promise<void>;
}

const mobileQuery = "(max-width: 760px)";
function subscribeMobile(onChange: () => void) {
  const query = window.matchMedia(mobileQuery);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function updatePreviewUrl(routeId: string | null) {
  const url = new URL(window.location.href);
  if (routeId) url.searchParams.set("routePreview", routeId);
  else url.searchParams.delete("routePreview");
  window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

export function GlobalSearch({
  ref,
  toolbarAction, catalog = [], onOpenPlan, onCandidate, confirmLabel, onResults,
  insertionLabel,
  onClose,
  onOpenChange,
  onPreviewChange,
  placeholder,
  placeSearchDisabled,
  placeSearchDisabledReason,
  featuredRoutes,
  categories,
  onSearchPlaces,
  onSelectPlace,
  onLoadFeaturedRoute,
}: GlobalSearchProps) {
  const isMobile = useSyncExternalStore(subscribeMobile, () => window.matchMedia(mobileQuery).matches, () => false);
  const historyRepository = useMemo(() => new LocalSearchHistoryRepository(), []);
  const rootRef = useRef<HTMLElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);
  const initialUrlHandledRef = useRef(false);
  const shouldFocusInputRef = useRef(false);
  const closeTimerRef = useRef<number | null>(null);
  const [state, setState] = useState<GlobalSearchState>("closed");
  const [isClosing, setIsClosing] = useState(false);
  const [candidate, setCandidate] = useState<PlaceCandidate | null>(null);
  const [query, setQuery] = useState("");
  const [recentQueries, setRecentQueries] = useState<string[]>(() => (
    historyRepository.list()
  ));
  const [placeItems, setPlaceItems] = useState<PlaceCandidate[]>([]);
  const [placeStatus, setPlaceStatus] = useState<PlaceSearchStatus>("idle");
  const [placeError, setPlaceError] = useState("");
  const [previewRoute, setPreviewRoute] = useState<FeaturedDrivingRoute | null>(null);

  const isSearchOpen = state === "discovering" || state === "filtering";
  useEffect(() => { onOpenChange?.(isSearchOpen || state === "preview-dialog"); onPreviewChange?.(state === "preview-dialog"); }, [isSearchOpen, state, onOpenChange, onPreviewChange]);
  const desktopHint = insertionLabel ? "搜索地点" : "搜索地点或路线";
  const normalizedQuery = query.trim().toLocaleLowerCase("zh-CN");
  const matchedRoutes = useMemo(() => {
    if (!normalizedQuery) return featuredRoutes;
    return featuredRoutes.filter((route) => (
      [route.name, route.description, ...route.keywords]
        .join(" ")
        .toLocaleLowerCase("zh-CN")
        .includes(normalizedQuery)
    ));
  }, [featuredRoutes, normalizedQuery]);

  const recordQuery = useCallback((value: string) => {
    try {
      setRecentQueries(historyRepository.record(value));
    } catch {
      // 搜索历史不可写不应阻断搜索和路线浏览。
    }
  }, [historyRepository]);

  const closeSearch = useCallback((restoreFocus = true) => {
    requestIdRef.current += 1;
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    setCandidate(null); onCandidate?.(null);
    setIsClosing(true);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const finishClose = () => {
      closeTimerRef.current = null;
      onClose?.();
      setState("closed");
      setIsClosing(false);
      setQuery("");
      setPlaceItems([]);
      setPlaceStatus("idle");
      setPlaceError("");
      inputRef.current?.blur();
      if (restoreFocus) {
        window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
      }
    };
    if (reducedMotion || window.matchMedia("(max-width: 760px)").matches) finishClose();
    else closeTimerRef.current = window.setTimeout(finishClose, 160);
  }, [onClose, onCandidate]);

  const openDiscovering = useCallback(() => {
    requestIdRef.current += 1;
    setQuery("");
    setPlaceItems([]);
    setPlaceStatus("idle");
    if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
    setIsClosing(false);
    flushSync(() => { setState("discovering"); onOpenChange?.(true); });
    inputRef.current?.focus({ preventScroll: true });
  }, [onOpenChange]);

  useEffect(() => { onResults?.(placeItems); }, [onResults, placeItems]);
  const previewPlace = useCallback((item: PlaceCandidate) => { setCandidate(item); onCandidate?.(item); }, [onCandidate]);
  useImperativeHandle(ref, () => ({ open: openDiscovering, close: closeSearch, preview: previewPlace }), [openDiscovering, closeSearch, previewPlace]);

  const closePreview = useCallback((loaded = false) => {
    updatePreviewUrl(null);
    setPreviewRoute(null);
    setState(loaded ? "closed" : "discovering");
    if (loaded) window.requestAnimationFrame(() => triggerRef.current?.focus({ preventScroll: true }));
  }, []);

  const loadPreview = async (signal: AbortSignal) => {
    if (!previewRoute) return;
    await onLoadFeaturedRoute(previewRoute, signal);
    if (!signal.aborted) closePreview(true);
  };

  const openPreview = useCallback((route: FeaturedDrivingRoute) => {
    recordQuery(route.name);
    setPreviewRoute(route);
    setState("preview-dialog");
    inputRef.current?.blur();
    updatePreviewUrl(route.id);
  }, [recordQuery]);

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (initialUrlHandledRef.current) return;
    const routeId = new URL(window.location.href).searchParams.get("routePreview");
    const route = featuredRoutes.find((item) => item.id === routeId);
    if (!route) return;
    const timer = window.setTimeout(() => {
      if (initialUrlHandledRef.current) return;
      initialUrlHandledRef.current = true;
      setPreviewRoute(route);
      setState("preview-dialog");
    }, 0);
    return () => window.clearTimeout(timer);
  }, [featuredRoutes]);

  useEffect(() => {
    if (!isSearchOpen || !shouldFocusInputRef.current) return;
    shouldFocusInputRef.current = false;
    window.requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }));
  }, [isSearchOpen, state]);

  useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('dialog[open], [role="dialog"], [role="alertdialog"]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (event.target instanceof HTMLElement && event.target.closest("input,textarea,[contenteditable=true]")) return;
        if (state === "closed") openDiscovering();
        return;
      }
      if (event.key === "Escape" && isSearchOpen) {
        event.preventDefault();
        closeSearch();
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [closeSearch, isSearchOpen, openDiscovering, state]);

  const runPlaceSearch = useCallback(async (value: string) => {
    const keyword = value.trim();
    if (!keyword) return;
    if (placeSearchDisabled) {
      setPlaceItems([]);
      setPlaceStatus("unavailable");
      return;
    }
    const requestId = ++requestIdRef.current;
    setPlaceStatus("loading");
    setPlaceError("");
    try {
      const results = await onSearchPlaces(keyword);
      if (requestIdRef.current !== requestId) return;
      setPlaceItems(results);
      setPlaceStatus(results.length ? "idle" : "empty");
    } catch (error) {
      if (requestIdRef.current !== requestId) return;
      setPlaceItems([]);
      setPlaceStatus("failed");
      setPlaceError(error instanceof Error ? error.message : "地点搜索失败，请稍后重试");
    }
  }, [onSearchPlaces, placeSearchDisabled]);

  useEffect(() => {
    if (state !== "filtering" || !query.trim()) return;
    const timer = window.setTimeout(() => void runPlaceSearch(query), 280);
    return () => window.clearTimeout(timer);
  }, [query, runPlaceSearch, state]);

  const applyQuery = useCallback((value: string) => {
    requestIdRef.current += 1;
    setPlaceItems([]);
    setPlaceStatus("idle");
    setCandidate(null); onCandidate?.(null);
    setQuery(value);
    setState(value.trim() ? "filtering" : "discovering");
    shouldFocusInputRef.current = true;
  }, [onCandidate]);

  const choosePlace = useCallback((item: PlaceCandidate) => {
    recordQuery(query || item.name);
    void onSelectPlace(item);
    closeSearch(false);
  }, [closeSearch, onSelectPlace, query, recordQuery]);

  const focusSearchOption = (direction: 1 | -1, current?: HTMLElement) => {
    const options = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>("[data-search-option]") ?? [],
    );
    if (!options.length) return;
    const currentIndex = current ? options.indexOf(current) : -1;
    const nextIndex = currentIndex < 0
      ? direction === 1 ? 0 : options.length - 1
      : (currentIndex + direction + options.length) % options.length;
    options[nextIndex]?.focus({ preventScroll: true });
  };

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      focusSearchOption(event.key === "ArrowDown" ? 1 : -1);
      return;
    }
    if (event.key !== "Enter" || state !== "filtering") return;
    event.preventDefault();
    if (matchedRoutes[0]) openPreview(matchedRoutes[0]);
    else if (placeItems[0]) previewPlace(placeItems[0]);
    else recordQuery(query);
  };

  const handleOptionKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    focusSearchOption(event.key === "ArrowDown" ? 1 : -1, event.currentTarget);
  };

  const clearQuery = () => {
    requestIdRef.current += 1;
    setPlaceItems([]);
    setPlaceStatus("idle");
    applyQuery("");
    inputRef.current?.focus({ preventScroll: true });
  };
  const clearHistory = () => {
    historyRepository.clear();
    setRecentQueries([]);
  };

  const insertionContext = insertionLabel ? (
    <div data-glass="inset" className="search-insertion-context" role="status">
      <span>{insertionLabel}</span>
    </div>
  ) : null;

  return (
    <>
      <section
        ref={rootRef}
        className={`global-search is-${state}${isClosing ? " is-closing" : ""}`}
        data-state={state}
        aria-label="全局搜索"
      >
        {isSearchOpen ? (
          <button
            type="button"
            className={`global-search-overlay${isClosing ? " is-closing" : ""}`}
            aria-label="关闭全局搜索"
            tabIndex={-1}
            onClick={() => closeSearch()}
          />
        ) : null}
        {state === "preview-dialog" ? null : isSearchOpen ? (
          <div className="global-search__header">
            <form
              data-glass={isMobile ? "surface" : undefined} className="global-search__bar"
              role="search"
              onSubmit={(event) => event.preventDefault()}
            >
              <SearchIcon />
              <input
                ref={inputRef}
                type="search"
                autoComplete="off"
                value={query}
                aria-label="搜索地点或热门自驾路线"
                placeholder={isMobile ? insertionLabel ?? placeholder : desktopHint}
                title={insertionLabel ?? desktopHint}
                onChange={(event) => applyQuery(event.target.value)}
                onKeyDown={handleInputKeyDown}
              />
              {query ? (
                <button
                  type="button"
                  className="global-search__clear"
                  aria-label="清空搜索"
                  title="清空搜索"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={clearQuery}
                >
                  <CloseIcon />
                </button>
              ) : null}
            </form>
            {toolbarAction}
            <button
              type="button"
              className="global-search__close"
              aria-label="返回上级"
              title="返回上级"
              onClick={() => closeSearch()}
            >
              <CloseIcon />
            </button>
          </div>
        ) : (
          <div className="global-search__toolbar" data-glass="surface">
            <button
              ref={triggerRef}
              type="button"
              className="global-search__trigger"
              aria-label="打开全局搜索"
              onClick={openDiscovering}
            >
              <SearchIcon />
              <span>搜索地点或路线</span>
              <kbd>⌘ K</kbd>
            </button>
            {toolbarAction}
          </div>
        )}

        {state === "discovering" ? (
          <div className="global-search__panel global-search__discover-panel">
            {insertionContext}
            {recentQueries.length ? (
              <section className="search-discovery-section">
                <header className="search-discovery-heading">
                  <h2>最近搜索</h2>
                  <button type="button" onClick={clearHistory}>清除</button>
                </header>
                <div className="search-history-row">
                  {recentQueries.map((item) => (
                    <button key={item} type="button" onClick={() => applyQuery(item)}>
                      {item}
                    </button>
                  ))}
                </div>
              </section>
            ) : null}

            <section className="search-discovery-section">
              <header className="search-discovery-heading"><h2>分类浏览</h2></header>
              <div className="search-category-row">
                {categories.map((category) => (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => applyQuery(category.query)}
                  >
                    <span>{category.label}</span>
                    {category.count > 1 ? <small>{category.count}</small> : null}
                  </button>
                ))}
              </div>
            </section>

            {!insertionLabel ? <section className="search-discovery-section">
              <header className="search-discovery-heading"><h2>热门自驾路线</h2></header>
              <div className="featured-route-card-row">
                {featuredRoutes.map((route) => (
                  <button
                    key={route.id}
                    type="button"
                    data-glass={isMobile ? "inset" : undefined} className="featured-route-card"
                    onClick={() => openPreview(route)}
                  >
                    <span className="featured-route-card__preview">
                      <Image
                        src={route.previewImageSrc}
                        alt=""
                        width={132}
                        height={132}
                        loading="lazy"
                        unoptimized
                      />
                    </span>
                    <strong>{route.name}</strong>
                    <small>约 {route.estimatedDistanceKilometers.toLocaleString("en-US")} km</small>
                    <ChevronRight className="featured-route-card__arrow" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </section> : null}
          </div>
        ) : null}

        {state === "filtering" ? (
          <div className="global-search__panel global-search__filter-panel">
            {insertionContext}
            <header className="search-filter-summary">
              <span>搜索结果</span>
              {!insertionLabel ? <strong>{matchedRoutes.length} 条热门路线</strong> : null}
            </header>
            {catalog.filter(row => row.name.includes(query.trim())).map(row => (
              <button key={row.id} type="button" className="search-route-result" data-search-option
                onClick={async () => { if (await onOpenPlan?.(row.id)) closeSearch(false); }}>我的路线 · {row.name}</button>
            ))}
            {matchedRoutes.map((route) => (
              <button
                key={route.id}
                type="button"
                data-glass="inset" className="search-route-result"
                data-search-option
                onClick={() => openPreview(route)}
                onKeyDown={handleOptionKeyDown}
              >
                <span className="search-route-result__icon"><RoadbookMark /></span>
                <span><strong>{route.name}</strong><small>{route.roadCodes.join(" · ")}</small></span>
              </button>
            ))}
            <div className="search-filter-divider"><span>地点</span></div>
            {placeStatus === "loading" ? <p className="search-message" role="status" aria-label="正在搜索地点"><MobiusLoader /></p> : null}
            {placeStatus === "unavailable" ? <p className="search-message">{placeSearchDisabledReason ?? "当前无法搜索地点"}</p> : null}
            {placeStatus === "empty" ? <p className="search-message">没有找到匹配地点。</p> : null}
            {placeStatus === "failed" ? (
              <div className="search-message search-message--error" role="status">
                <span>{placeError}</span>
                <button type="button" onClick={() => void runPlaceSearch(query)}>重试</button>
              </div>
            ) : null}
            {candidate && <button type="button" className="workspace-confirm-place"
              disabled={isClosing} onClick={() => choosePlace(candidate)}>{confirmLabel || "确认添加"} · {candidate.name}</button>}
            {placeItems.map((item, index) => (
              <button
                type="button"
                data-glass="inset" className="search-place-result"
                data-search-option
                key={item.id}
                aria-pressed={candidate?.id === item.id} onClick={() => previewPlace(item)}
                onKeyDown={handleOptionKeyDown}
              >
                <FilledLocationIcon />
                <span><strong>{index + 1}. {item.name}</strong><small>{item.address}</small></span>
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {state === "preview-dialog" && previewRoute ? (isMobile ? (
        <Suspense fallback={<p className="workspace-section-loading" role="status" aria-label="正在加载路线介绍…"><MobiusLoader size="lg" /></p>}>
          <FeaturedRoutePreviewDialog key={previewRoute.id} route={previewRoute} inline onClose={() => closePreview()}
            onLoad={loadPreview} />
        </Suspense>
      ) : createPortal(
        <Suspense fallback={null}>
          <FeaturedRoutePreviewDialog key={previewRoute.id} route={previewRoute} onClose={() => closePreview()}
            onLoad={loadPreview} />
        </Suspense>, document.body,
      )) : null}
    </>
  );
}
