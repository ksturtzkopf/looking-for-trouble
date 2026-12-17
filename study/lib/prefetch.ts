"use client";


import { PrefetchKind } from "next/dist/client/components/router-reducer/router-reducer-types";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";

export function prefetchFull(router: AppRouterInstance, route: string): void {
  router.prefetch(route, { kind: PrefetchKind.FULL });
}
