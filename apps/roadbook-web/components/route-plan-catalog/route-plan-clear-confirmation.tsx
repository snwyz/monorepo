"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

interface RoutePlanClearConfirmationProps {
  open: boolean;
  routeCount: number;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}

export function RoutePlanClearConfirmation({
  open,
  routeCount,
  onOpenChange,
  onConfirm,
}: RoutePlanClearConfirmationProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>清除本机草稿？</AlertDialogTitle>
          <AlertDialogDescription>
            当前浏览器中的 {routeCount} 条本机草稿将被移除，包括同步前保留的原稿。账号路线不受影响。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>取消</AlertDialogCancel>
          <AlertDialogAction
            className="text-destructive hover:border-destructive hover:bg-accent hover:text-destructive"
            onClick={onConfirm}
          >
            全部清除
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
