import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, HookApprovalRequestId, ThreadId } from "@t3tools/contracts";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { AtomRegistry } from "effect/reactivity";
import { getTranslationsSnapshot, GTProvider } from "gt-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import type { ScopedHookApprovalRequest } from "@t3tools/client-runtime/state/hook-approvals";

import { act } from "../../test/act";
import { initializeI18n } from "../i18n/initializeI18n";
import { pendingHookApprovalRequestsAtom } from "../state/hookApprovals";
import { HookApprovalNotice } from "./HookApprovalNotice";

initializeI18n();

function approval(threadId: string): ScopedHookApprovalRequest {
  return {
    environmentId: EnvironmentId.make("environment-a"),
    threadId: ThreadId.make(threadId),
    requestId: HookApprovalRequestId.make("approval-a"),
    createdAt: DateTime.makeUnsafe("2026-09-11T10:00:00.000Z"),
    command: "git status",
    cwd: "G:\\workspace",
    reason: "Check the worktree",
  };
}

async function renderNotice(approvals: ReadonlyArray<ScopedHookApprovalRequest>) {
  await using stack = new AsyncDisposableStack();
  const registry = stack.adopt(
    AtomRegistry.make({
      initialValues: [[pendingHookApprovalRequestsAtom, approvals, { skipInitialRun: true }]],
    }),
    (value) => value.dispose(),
  );
  const root = createRootRoute({
    component: () => (
      <>
        <HookApprovalNotice />
        <Outlet />
      </>
    ),
  });
  const thread = createRoute({
    getParentRoute: () => root,
    path: "/$environmentId/$threadId",
    component: () => null,
  });
  const router = createRouter({
    routeTree: root.addChildren([thread]),
    history: createMemoryHistory({ initialEntries: ["/environment-a/thread-b"] }),
    disableGlobalCatchBoundary: true,
  });
  await router.load();
  const translations = await getTranslationsSnapshot("en");
  const markup = renderToStaticMarkup(
    <GTProvider locale="en" translations={translations}>
      <RegistryContext.Provider value={registry}>
        <RouterProvider router={router} />
      </RegistryContext.Provider>
    </GTProvider>,
  );
  const resources = stack.move();
  return { markup, router, [Symbol.asyncDispose]: () => resources[Symbol.asyncDispose]() };
}

describe("HookApprovalNotice", () => {
  it("opens the requesting thread from another active thread", async () => {
    await using notice = await renderNotice([approval("thread-a")]);

    const href = /href="([^"]+)"/.exec(notice.markup)?.[1];
    expect(href).toBe("/environment-a/thread-a");
    if (href === undefined) throw new Error("Missing approval thread link");
    await act(() => notice.router.navigate({ to: href }));

    expect(notice.router.state.location.pathname).toBe("/environment-a/thread-a");
  });

  it("hides when no approval remains", async () => {
    await using notice = await renderNotice([]);

    expect(notice.markup).not.toContain("<a ");
  });
});
