import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { HookApprovalRequestId } from "@t3tools/contracts/hookApproval";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { GTProvider } from "gt-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";
import type { ScopedHookApprovalRequest } from "@t3tools/client-runtime/state/hook-approvals";

import { act } from "../../test/act";
import { pendingHookApprovalRequestsAtom } from "../state/hookApprovals";
import { HookApprovalNotice } from "./HookApprovalNotice";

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
  const markup = renderToStaticMarkup(
    <GTProvider>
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
