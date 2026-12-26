import { RegistryContext } from "@effect/atom-react";
import {
  childApprovalRequestKey,
  type ChildThreadApproval,
} from "@t3tools/client-runtime/state/thread-requests";
import { approvalExplanationTarget } from "@t3tools/client-runtime/state/approval-explanations";
import { EnvironmentId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../../test/render";
import { childThreadApprovalsAtom } from "../../state/threads";
import { childApprovals } from "../../state/childApprovals";
import { approvalExplanationAtom } from "../../state/approvalExplanations";
import { environmentSession } from "../../state/session";

const state = vi.hoisted(() => ({ respond: vi.fn() }));

vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => state.respond }));

import { ChildThreadApprovals } from "./ChildThreadApprovals";

function setup(requestKind: "command" | "permission" = "command", handled = false) {
  state.respond.mockReset();
  state.respond
    .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Child environment offline"))))
    .mockResolvedValueOnce(AsyncResult.success(undefined));
  const thread = {
    environmentId: EnvironmentId.make("child-env"),
    threadId: ThreadId.make("child"),
  };
  const entry: ChildThreadApproval = {
    thread,
    title: "Compile task",
    approval: {
      requestId: RuntimeRequestId.make("approval"),
      requestKind,
      detail: "Run compiler",
      createdAt: "2026-11-01T00:00:00.000Z",
      responseCapability: "live",
    },
  };
  const parent = { ...thread, threadId: ThreadId.make("parent") };
  const registry = AtomRegistry.make({
    initialValues: [
      [
        environmentSession.sessionStateAtom(thread.environmentId),
        AsyncResult.success({
          authenticated: true,
          auth: {
            policy: "remote-reachable",
            bootstrapMethods: [],
            sessionMethods: [],
            sessionCookieName: "t3_session",
          },
          permissions: [AuthOrchestrationOperateScope],
        }),
      ],
      [childThreadApprovalsAtom(parent), [entry]],
      [
        childApprovals.pending(parent),
        {
          entries: [],
          failed: [],
          handledRequestKeys: new Set(
            handled ? [childApprovalRequestKey(thread, entry.approval.requestId)] : [],
          ),
        },
      ],
      [
        approvalExplanationAtom(approvalExplanationTarget(thread, entry.approval)),
        AsyncResult.initial(),
      ],
    ],
  });
  return { parent, registry };
}

it.each(["command", "permission"] as const)(
  "shows a failed %s decision and clears the error when the user retries",
  async (requestKind) => {
    const { parent, registry } = setup(requestKind);
    using _registry = { [Symbol.dispose]: () => registry.dispose() };
    await using screen = await render(
      <RegistryContext value={registry}>
        <ChildThreadApprovals threadRef={parent} onOpenThread={() => {}} />
      </RegistryContext>,
    );
    await screen.getByRole("button", { name: "Approve", exact: true }).click();
    await expect.element(screen.getByRole("alert")).toHaveTextContent("Child environment offline");
    await screen.getByRole("button", { name: "Approve", exact: true }).click();
    await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  },
);

it("keeps a child request out of the parent when its custom approval already owns it", async () => {
  const { parent, registry } = setup("command", true);
  using _registry = { [Symbol.dispose]: () => registry.dispose() };
  await using screen = await render(
    <RegistryContext value={registry}>
      <ChildThreadApprovals threadRef={parent} onOpenThread={() => {}} />
    </RegistryContext>,
  );
  await expect
    .element(screen.getByRole("button", { name: "Approve", exact: true }))
    .not.toBeInTheDocument();
});
