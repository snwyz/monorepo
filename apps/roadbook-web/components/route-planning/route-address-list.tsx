"use client";

import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import type { RouteLegTravelModes, RouteTravelMode, WebMapProvider } from "@roadbook/map/web";
import { CloudSunIcon, Ellipsis, GripVerticalIcon, Replace } from "lucide-react";
import { type CSSProperties, type ReactNode, useRef } from "react";

import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { NavigationIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { useMobileSwipeRemoval } from "@/components/ui/use-mobile-swipe-removal";
import { type ControlPoint } from "@/domain/route-planning/model";
import { createMapNavigationUri } from "@/lib/map-navigation/map-navigation-uri";
import { getRouteLegTravelMode, routeTravelModeLabels } from "@/domain/route-planning/route-leg-travel-mode";
import { RouteTravelModeIcon } from "./route-travel-mode-icon";

interface RouteAddressListProps {
  routeActions?: ReactNode;
  provider: WebMapProvider;
  controlPoints: ControlPoint[];
  includeReturn: boolean;
  legTravelModes?: RouteLegTravelModes;
  selectedControlPointId: string | null;
  selectedRouteLegId: string | null;
  pendingControlPointId: string | null;
  onSelectControlPoint: (id: string) => void;
  onShowWeather: (id: string) => void;
  onSelectRouteLeg: (id: string) => void;
  onAddWaypoint: (fromId: string, toId: string) => void;
  onAppendWaypoint: () => void;
  addWaypointDisabledReason?: string;
  onReorder: (activeId: string, overId: string) => void;
  onReplaceEndpoint: (index: number) => void;
  onRemove: (id: string) => void;
}

interface SortableAddressSequenceProps {
  provider: WebMapProvider;
  point: ControlPoint;
  index: number;
  controlPointCount: number;
  nextPoint: ControlPoint | undefined;
  isSelected: boolean;
  isLegSelected: boolean;
  isPending: boolean;
  travelMode: RouteTravelMode;
  navigationMode: RouteTravelMode;
  onSelectControlPoint: (id: string) => void;
  onShowWeather: (id: string) => void;
  onSelectRouteLeg: (id: string) => void;
  onAddWaypoint: (fromId: string, toId: string) => void;
  addWaypointDisabledReason?: string;
  onReplaceEndpoint: (index: number) => void;
  onRemove: (id: string) => void;
}

function SortableAddressSequence({
  provider,
  point,
  index,
  controlPointCount,
  nextPoint,
  isSelected,
  isLegSelected,
  isPending,
  travelMode,
  navigationMode,
  onSelectControlPoint,
  onShowWeather,
  onSelectRouteLeg,
  onAddWaypoint,
  addWaypointDisabledReason,
  onReplaceEndpoint,
  onRemove,
}: SortableAddressSequenceProps) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: point.id });
  const canReplaceDestination = controlPointCount > 1 && index === controlPointCount - 1 && !isPending;
  const openingSearch = useRef(false);
  const legId = nextPoint ? `${point.id}:${nextPoint.id}` : null;
  const resolvingAddress = point.address === "地址解析中…";
  const isUnresolved = point.address === "未识别地址" || resolvingAddress;
  const verticalTransform = transform ? { ...transform, x: 0 } : null;
  const {
    swipeOffset,
    swipeActionClipPath,
    isSwipeDeleteReady,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleLostPointerCapture,
    shouldSuppressClick,
  } = useMobileSwipeRemoval({
    onRequestRemoval: () => onRemove(point.id),
    ignoredTargetSelector: ".address-row__navigation, .address-row__weather",
  });

  const handleSelectClick = () => {
    if (shouldSuppressClick()) return;
    onSelectControlPoint(point.id);
  };

  return (
    <div
      ref={setNodeRef}
      className={`address-sequence${isDragging ? " is-dragging" : ""}`}
      style={{
        transform: CSS.Transform.toString(verticalTransform),
        transition,
      }}
    >
      <div className="address-row-shell">
        <div
          style={{ clipPath: swipeActionClipPath }}
          className={`address-row__swipe-action${isSwipeDeleteReady ? " is-ready" : ""}`}
          aria-hidden="true"
        >
          <TrashIcon />
          <span>{isSwipeDeleteReady ? "松开删除" : "左滑删除"}</span>
        </div>
        <div
          className={`address-row ${isSelected ? "is-selected" : ""} ${isUnresolved ? "is-unresolved" : ""}${swipeOffset < 0 ? " is-swiping" : ""}`}
          style={{ "--address-swipe-offset": `${swipeOffset}px` } as CSSProperties}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handleLostPointerCapture}
        >
          <button
            type="button"
            className="address-row__select"
            {...attributes}
            {...listeners}
            onClick={handleSelectClick}
            aria-pressed={isSelected}
            title={controlPointCount > 1 ? "点击定位，长按拖拽排序" : "点击定位"}
          >
            <span className="address-row__point">
              <span className="sr-only">{index + 1}</span>
            </span>
            <span className="address-row__copy">
              <span className="address-row__title"><strong>{point.name}</strong></span>
              <small>{resolvingAddress ? "\u00a0" : point.address}</small>
            </span>
            {controlPointCount > 1 && <span className="address-row__drag" aria-hidden="true"><GripVerticalIcon /></span>}
          </button>
          <button
            type="button"
            className="address-row__weather"
            aria-label={`查看${point.name}的天气`}
            title="查看未来七天天气"
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onShowWeather(point.id);
            }}
          >
            <CloudSunIcon aria-hidden="true" />
          </button>
          <a
            className="address-row__navigation"
            href={createMapNavigationUri({ provider, to: point, travelMode: navigationMode })}
            aria-label={`使用${provider === "amap" ? "高德" : "腾讯"}地图导航到${point.name}`}
            title={`在${provider === "amap" ? "高德" : "腾讯"}地图中导航到此点`}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <NavigationIcon />
          </a>
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="address-row__more" title="更多操作" aria-label={`${point.name}的更多操作`}
                onPointerDown={(event) => event.stopPropagation()}>
                <Ellipsis size={18} aria-hidden="true" />
              </button>
            </PopoverTrigger>
            <PopoverContent placement="bottomRight" className="route-point-menu" aria-label="点位操作"
              onPointerDown={(event) => event.stopPropagation()}
              onCloseAutoFocus={(event) => {
                if (openingSearch.current) event.preventDefault();
                openingSearch.current = false;
              }}>
              {canReplaceDestination && (
                <PopoverClose asChild>
                  <button type="button" onClick={() => {
                    openingSearch.current = true;
                    onReplaceEndpoint(index);
                  }}>
                    <Replace size={16} aria-hidden="true" />替换终点
                  </button>
                </PopoverClose>
              )}
              <PopoverClose asChild>
                <button type="button" className="route-point-menu__remove"
                  aria-label={`${isPending ? "取消" : "删除"}${point.name}`} onClick={() => onRemove(point.id)}>
                  <TrashIcon />{isPending ? "取消本次选点" : "删除点位"}
                </button>
              </PopoverClose>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {controlPointCount > 1 && nextPoint && legId ? (
        <div className={`leg-row ${isLegSelected ? "is-selected" : ""}`}>
          <button
            type="button"
            className="leg-link"
            onClick={() => onSelectRouteLeg(legId)}
            aria-label={`选择第 ${index + 1} 路段`}
            aria-pressed={isLegSelected}
          >
            <span className="leg-link__connector" aria-hidden="true" /><RouteTravelModeIcon mode={travelMode} /><small>{index === controlPointCount - 1 ? "返回起点" : `路段 ${index + 1}`} · {routeTravelModeLabels[travelMode]}</small>
          </button>
          <button
            type="button"
            className="leg-add-waypoint"
            disabled={Boolean(addWaypointDisabledReason)}
            title={addWaypointDisabledReason ?? `在${point.name}与${nextPoint.name}之间添加途经点`}
            aria-label={`在${point.name}与${nextPoint.name}之间添加途经点`}
            onClick={() => onAddWaypoint(point.id, nextPoint.id)}
          >
            <span aria-hidden="true">＋</span> 添加途经点
          </button>
        </div>
      ) : null}
    </div>
  );
}

export function RouteAddressList({
  routeActions,
  provider,
  controlPoints,
  includeReturn,
  legTravelModes,
  selectedControlPointId,
  selectedRouteLegId,
  pendingControlPointId,
  onSelectControlPoint,
  onShowWeather,
  onSelectRouteLeg,
  onAddWaypoint,
  addWaypointDisabledReason,
  onReorder,
  onReplaceEndpoint,
  onRemove,
  onAppendWaypoint,
}: RouteAddressListProps) {
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        delay: 250,
        tolerance: 6,
      },
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 250,
        tolerance: 6,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    onReorder(String(active.id), String(over.id));
  };

  return (
    <aside data-glass="desktop" className="address-list widget" aria-label="路线顺序">
      {routeActions}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={controlPoints.map((point) => point.id)}
          strategy={verticalListSortingStrategy}
        >
          <div className="address-list__body">
            {controlPoints.map((point, index) => {
              const nextPoint = controlPoints[index + 1] ?? (includeReturn ? controlPoints[0] : undefined);
              const legId = nextPoint ? `${point.id}:${nextPoint.id}` : null;
              return (
                <SortableAddressSequence
                  key={point.id}
                  provider={provider}
                  point={point}
                  index={index}
                  controlPointCount={controlPoints.length}
                  nextPoint={nextPoint}
                  isSelected={selectedControlPointId === point.id}
                  isLegSelected={Boolean(legId && selectedRouteLegId === legId)}
                  isPending={pendingControlPointId === point.id}
                  travelMode={getRouteLegTravelMode({ legTravelModes }, legId ?? "")}
                  navigationMode={getRouteLegTravelMode({ legTravelModes }, index > 0 ? `${controlPoints[index - 1].id}:${point.id}` : includeReturn ? `${controlPoints[controlPoints.length - 1].id}:${point.id}` : legId ?? "")}
                  onSelectControlPoint={onSelectControlPoint}
                  onShowWeather={onShowWeather}
                  onSelectRouteLeg={onSelectRouteLeg}
                  onAddWaypoint={onAddWaypoint}
                  addWaypointDisabledReason={addWaypointDisabledReason}
                  onReplaceEndpoint={onReplaceEndpoint}
                  onRemove={onRemove}
                />
              );
            })}
            {controlPoints.length >= 2 && <button type="button" className="route-plan-append" onClick={onAppendWaypoint}
              disabled={Boolean(addWaypointDisabledReason)} title={addWaypointDisabledReason}>
              <PlusIcon />添加途经点
            </button>}
          </div>
        </SortableContext>
      </DndContext>
    </aside>
  );
}
