"use client";

import { lazy, Suspense, type CSSProperties, type ReactNode, useId, useState } from "react";

import { RoadbookMark } from "@/components/branding/roadbook-mark";
import { RoutePlanThumbnail } from "./route-plan-thumbnail";
import { Button } from "@/components/ui/button";
import { CheckIcon, ChevronDownIcon, EditIcon, MoreIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { useMobileSwipeRemoval } from "@/components/ui/use-mobile-swipe-removal";
import {
  formatPlanDisplayName,
  formatPlanUpdatedDateHeading,
  formatPlanUpdatedTime,
  getPlanUpdatedDateKey,
  type RoutePlan,
  type RoutePlanSummary,
} from "@/domain/route-planning/model";

const RoutePlanDeleteConfirmation = lazy(() =>
  import("@/components/route-plan-catalog/route-plan-delete-confirmation").then(
    (module) => ({ default: module.RoutePlanDeleteConfirmation }),
  ),
);

interface RoutePlanSelectorProps {
  catalog: RoutePlanSummary[];
  countReady?: boolean;
  catalogReady: boolean;
  activePlan: RoutePlan | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resumeLabel?: string;
  contextLabel?: string;
  headerAction?: ReactNode;
  catalogStatus?: ReactNode;
  onHistory?: () => void;
  onSync?: () => void;
  isAccountRoute: (id: string) => boolean;
  syncIssue: (id: string) => string | undefined;
  onCreate: () => void;
  onLoad: (id: string) => Promise<boolean>;
  onRename: (name: string) => void;
  onDelete: (id: string) => void;
}

interface RoutePlanRowProps {
  plan: RoutePlanSummary;
  isActive: boolean;
  issue?: string;
  onLoad: (id: string) => Promise<boolean>;
  onLoaded: () => void;
  onRequestDelete: (id: string, label: string) => void;
}

interface RoutePlanDateGroup {
  key: string;
  label: string;
  plans: RoutePlanSummary[];
}

function groupPlansByUpdatedDate(plans: RoutePlanSummary[]): RoutePlanDateGroup[] {
  return plans.reduce<RoutePlanDateGroup[]>((groups, plan) => {
    const key = getPlanUpdatedDateKey(plan.updatedAt);
    const existingGroup = groups.find((group) => group.key === key);
    if (existingGroup) {
      existingGroup.plans.push(plan);
      return groups;
    }
    groups.push({
      key,
      label: formatPlanUpdatedDateHeading(plan.updatedAt),
      plans: [plan],
    });
    return groups;
  }, []);
}

function RoutePlanRow({ plan, issue, isActive, onLoad, onLoaded, onRequestDelete }: RoutePlanRowProps) {
  const planLabel = formatPlanDisplayName(plan);
  const detail = issue ? (issue === "conflict" ? "版本冲突" : "同步失败")
    : plan.countUnknown ? "" : `${plan.controlPointCount} 个途经点`;
  const planTime = formatPlanUpdatedTime(plan.updatedAt);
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
    onRequestRemoval: () => onRequestDelete(plan.id, planLabel),
    ignoredTargetSelector: ".plan-row__action",
  });

  const handleLoad = async () => {
    if (shouldSuppressClick()) return;
    if (await onLoad(plan.id)) onLoaded();
  };

  return (
    <div className={`plan-row-shell${isActive ? " is-active" : ""}`}>
      <div
        style={{ clipPath: swipeActionClipPath }}
        className={`plan-row__swipe-action${isSwipeDeleteReady ? " is-ready" : ""}`}
        aria-hidden="true"
      >
        <TrashIcon />
        <span>{isSwipeDeleteReady ? "松开删除" : "左滑删除"}</span>
      </div>
      <button
        data-glass="inset" className={`plan-row ${isActive ? "is-active" : ""}${swipeOffset < 0 ? " is-swiping" : ""}`}
        style={{ "--plan-swipe-offset": `${swipeOffset}px` } as CSSProperties}
        type="button"
        disabled={!plan.loadable}
        onClick={handleLoad}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onLostPointerCapture={handleLostPointerCapture}
        aria-current={isActive ? "true" : undefined}
        aria-label={`加载路线${planLabel}，${planTime}${detail ? "，" + detail : ""}`}
      >
        <span className="plan-row__route"><RoutePlanThumbnail thumbnail={plan.thumbnail} /></span>
        <span className="plan-row__copy">
          <strong>{planLabel}</strong>
          <small>
            <time dateTime={plan.updatedAt}>{planTime}</time>
            {detail && <><span aria-hidden="true">·</span>
              <span className={issue ? "route-sync-issue" : undefined}>{detail}</span></>}
          </small>
        </span>
        <span className="plan-row__trailing">
          {isActive ? (
            <span className="plan-row__selected-mark" aria-hidden="true">
              <CheckIcon />
            </span>
          ) : null}
          <span
            className="plan-row__action"
            role="button"
            tabIndex={0}
            onClick={(event) => {
              event.stopPropagation();
              onRequestDelete(plan.id, planLabel);
            }}
            onKeyDown={(event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              event.stopPropagation();
              onRequestDelete(plan.id, planLabel);
            }}
            aria-label={`删除${planLabel}`}
          >
            <TrashIcon />
          </span>
        </span>
      </button>
    </div>
  );
}

export function RoutePlanCreateButton({ onCreate }: { onCreate: () => void }) {
  return (
    <Button type="button" variant="secondary" className="plan-selector__create" onClick={onCreate}>
      <PlusIcon />新建规划
    </Button>
  );
}

export function RoutePlanSelector({
  catalog,
  catalogReady,
  activePlan,
  open,
  onOpenChange,
  resumeLabel,
  contextLabel,
  onCreate,
  onLoad,
  onRename,
  onDelete,
  countReady = true, headerAction, catalogStatus, onHistory, onSync, isAccountRoute, syncIssue,
}: RoutePlanSelectorProps) {
  const catalogId = useId();
  const [deleteConfirmationLoaded, setDeleteConfirmationLoaded] = useState(false);
  const [deleteCandidate, setDeleteCandidate] = useState<{ id: string; label: string } | null>(null);
  const [managementMenuOpen, setManagementMenuOpen] = useState(false);
  const [renameDraft, setRenameDraft] = useState<{ planId: string; value: string } | null>(null);
  const activePlanSummary = activePlan
    ? catalog.find((plan) => plan.id === activePlan.id)
    : undefined;
  const activePlanLabel = activePlan
    ? formatPlanDisplayName(activePlanSummary ?? activePlan)
    : "选择路线";
  const isEmptyCatalog = catalog.length === 0 && !resumeLabel;
  const showManagement = catalogReady && Boolean(activePlan || onHistory || onSync);
  const canToggleCatalog = !open || Boolean(resumeLabel);
  const isRenamingActivePlan = Boolean(
    activePlan && renameDraft?.planId === activePlan.id,
  );
  const planGroups = groupPlansByUpdatedDate(catalog);

  const closeSelector = () => {
    onOpenChange(false);
    setManagementMenuOpen(false);
    setRenameDraft(null);
  };

  const toggleSelector = () => {
    if (open) {
      closeSelector();
      return;
    }
    onOpenChange(true);
  };

  const requestDelete = (id: string, label: string) => {
    setDeleteConfirmationLoaded(true);
    setDeleteCandidate({ id, label });
  };

  const confirmDelete = () => {
    if (!deleteCandidate) return;
    onDelete(deleteCandidate.id);
    setDeleteCandidate(null);
  };

  const requestRename = () => {
    if (!activePlan) return;
    setManagementMenuOpen(false);
    setRenameDraft({ planId: activePlan.id, value: activePlanLabel });
  };

  const commitRename = () => {
    if (!activePlan || renameDraft?.planId !== activePlan.id) return;
    const nextName = renameDraft.value.trim();
    setRenameDraft(null);
    if (nextName !== activePlanLabel) onRename(nextName);
  };

  return (
    <section className="plan-selector" data-catalog-open={open} data-empty={isEmptyCatalog} aria-label="路线方案">
      <div data-glass="desktop" className="plan-selector__header">
        {canToggleCatalog ? (
          <button
            className="plan-selector__trigger"
            type="button"
            onClick={toggleSelector}
            aria-expanded={open}
            aria-controls={catalogId}
            aria-label={`${open ? "返回当前任务" : "查看我的路线"}，${contextLabel ?? activePlanLabel}`}
          >
            <span className="plan-selector__brand"><RoadbookMark /></span>
            <span className="plan-selector__copy">
              <small className="plan-selector__eyebrow">
                <span>我的路线</span>
                {countReady && catalog.length > 0 ? <span className="plan-selector__count">{catalog.length}</span> : null}
              </small>
              <span className="plan-selector__title">
                <strong title={contextLabel ?? activePlanLabel}>{contextLabel ?? activePlanLabel}</strong>
                <ChevronDownIcon className={open ? "is-rotated" : ""} />
              </span>
            </span>
          </button>
        ) : (
          <div className="plan-selector__heading">
            <span className="plan-selector__brand"><RoadbookMark /></span>
            <span className="plan-selector__copy">
              <span className="plan-selector__title">
                <strong>我的路线</strong>
                {countReady && catalog.length > 0 ? <span className="plan-selector__count">{catalog.length}</span> : null}
              </span>
            </span>
          </div>
        )}
        {!open && headerAction}
        {open && <RoutePlanCreateButton onCreate={() => { onCreate(); closeSelector(); }} />}
      </div>
      {(
        <div id={catalogId} data-glass="desktop" className={`plan-selector__menu${open ? " is-open" : ""}`}>
          {(resumeLabel || showManagement) && (
            <div className="plan-selector__actions">
              {resumeLabel && (
                <button type="button" className="plan-selector__resume" onClick={closeSelector}>
                  <ChevronDownIcon />{resumeLabel}
                </button>
              )}
              {showManagement ? (
                <span
                  className="plan-selector__management"
                  onBlur={(event) => {
                    const nextTarget = event.relatedTarget;
                    if (!(nextTarget instanceof Node) || !event.currentTarget.contains(nextTarget)) {
                      setManagementMenuOpen(false);
                    }
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Escape") setManagementMenuOpen(false);
                  }}
                >
                  <button
                    className="plan-selector__management-trigger"
                    type="button"
                    aria-label="管理已存路线"
                    aria-haspopup="menu"
                    aria-expanded={managementMenuOpen}
                    onClick={() => setManagementMenuOpen((value) => !value)}
                  >
                    <MoreIcon />
                  </button>
                  {managementMenuOpen ? (
                    <span data-glass="overlay" className="plan-selector__management-menu" role="menu">
                      {activePlan ? (
                        <button type="button" role="menuitem" onClick={requestRename}>
                          <EditIcon />
                          重命名当前路线
                        </button>
                      ) : null}
                      {onHistory && <button type="button" role="menuitem" onClick={() => { setManagementMenuOpen(false); onHistory(); }}>历史版本</button>}
                      {onSync && <button type="button" role="menuitem" onClick={() => { setManagementMenuOpen(false); onSync(); }}>开启自动同步</button>}
                    </span>
                  ) : null}
                </span>
              ) : null}
            </div>
          )}
          {isRenamingActivePlan ? (
            <form
              data-glass="inset" className="plan-selector__rename-panel"
              onSubmit={(event) => {
                event.preventDefault();
                commitRename();
              }}
            >
              <label htmlFor="route-plan-name-editor">路线名称</label>
              <input
                id="route-plan-name-editor"
                aria-describedby="route-plan-name-hint"
                autoFocus
                value={renameDraft?.value ?? ""}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setRenameDraft((current) => current
                    ? { ...current, value }
                    : current);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") setRenameDraft(null);
                }}
              />
              <div className="plan-selector__rename-footer">
                <small id="route-plan-name-hint">留空将使用地点自动命名</small>
                <span>
                  <button type="button" onClick={() => setRenameDraft(null)}>取消</button>
                  <button type="submit">完成</button>
                </span>
              </div>
            </form>
          ) : null}
          <div className="plan-selector__list">
            {catalogStatus}
            {!catalogReady ? (
              <p key="loading" className="empty-list plan-selector__loading" role="status">正在读取路线…</p>
            ) : catalog.length === 0 && !catalogStatus ? (
              <>
                <p className="empty-list plan-selector__empty-hint">还没有路线方案，点击上方新建规划开始。</p>
                {isEmptyCatalog && (
                  <div className="plan-selector__start">
                    <strong>从一个地点开始</strong>
                    <p>搜索地点，或双击地图添加途经点。</p>
                  </div>
                )}
              </>
            ) : null}
            {planGroups.map((group) => (
              <section className="plan-date-group" key={group.key} aria-label={group.label}>
                <h3>{group.label}</h3>
                {group.plans.map((plan) => (
                  <RoutePlanRow
                    key={plan.id}
                    plan={plan}
                    issue={syncIssue(plan.id)}
                    isActive={activePlan?.id === plan.id}
                    onLoad={onLoad}
                    onLoaded={closeSelector}
                    onRequestDelete={requestDelete}
                  />
                ))}
              </section>
            ))}
          </div>
        </div>
      )}
      {deleteConfirmationLoaded ? (
        <Suspense fallback={null}>
          <RoutePlanDeleteConfirmation
            open={Boolean(deleteCandidate)}
            planLabel={deleteCandidate?.label ?? null}
            accountRoute={Boolean(deleteCandidate && isAccountRoute(deleteCandidate.id))}
            onOpenChange={(nextOpen) => {
              if (!nextOpen) setDeleteCandidate(null);
            }}
            onConfirm={confirmDelete}
          />
        </Suspense>
      ) : null}
    </section>
  );
}
