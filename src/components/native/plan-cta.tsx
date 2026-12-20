"use client";

import * as React from "react";
import { APP_PLAN_NOTE } from "@/lib/native/plan-sales";
import { useNativeApp } from "@/lib/native/use-native-app";

/** Wraps an upgrade button: shown on the website, replaced by a short note inside the app. */
export function PlanCta({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const inApp = useNativeApp();
  if (inApp) return <p data-app-plan-note className={`text-xs leading-relaxed opacity-70 ${className}`}>{APP_PLAN_NOTE}</p>;
  return <>{children}</>;
}

/** Shown on the website only: prices and plan offers. */
export function WebOnly({ children }: { children: React.ReactNode }) {
  return useNativeApp() ? null : <>{children}</>;
}
