import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  EventId,
  NodeId,
  ProjectId,
  ProviderSessionId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as HookApprovalRegistry from "../hooks/HookApprovalRegistry.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as RuntimeRequestService from "./RuntimeRequestService.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";

const layerTest = ProviderReplayHarness.layerWithRegistry(
  { name: "hook-runtime-response" },
  ProviderAdapterRegistry.layerFromAdapters([]),
  { runEffectWorker: false },
).pipe(
  Layer.provideMerge(
    HookApprovalRegistry.layer.pipe(
      Layer.provide(NodeHttpServer.layerTest),
      Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    ),
  ),
);

it.effect.each([
  { decision: "accept", response: { decision: "allow" } },
  { decision: "decline", response: { decision: "deny", feedback: "Use a local command." } },
] as const)("delivers mirrored hook $decision responses to the waiting hook", (input) =>
  Effect.gen(function* () {
    const threadId = ThreadId.make("thread-hook-response");
    const providerSessionId = ProviderSessionId.make("session-hook-response");
    const providerInstanceId = ProviderInstanceId.make("codex");
    const orchestrator = yield* Orchestrator.OrchestratorV2;
    const sink = yield* EventSink.EventSinkV2;
    const hooks = yield* HookApprovalRegistry.HookApprovalRegistry;
    const service = yield* RuntimeRequestService.RuntimeRequestServiceV2;
    yield* orchestrator.dispatch({
      type: "thread.create",
      createdBy: "user",
      creationSource: "web",
      commandId: CommandId.make("hook-response:create"),
      threadId,
      projectId: ProjectId.make("project-hook-response"),
      title: "Hook response",
      modelSelection: { instanceId: providerInstanceId, model: "test-model" },
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: null,
    });
    const credential = yield* hooks.issue({
      threadId,
      providerInstanceId,
      runtimeSessionId: providerSessionId,
    });
    const response = yield* hooks
      .request(credential.token, {
        command: "git status",
        cwd: "C:/repo",
        reason: "Check state",
      })
      .pipe(Effect.forkScoped);
    const pending = Option.getOrThrow(
      yield* hooks.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;
    const requestId = RuntimeRequestId.make(`custom-hook:${pending.requestId}`);
    const now = yield* DateTime.now;
    yield* sink.write({
      events: [
        {
          id: EventId.make("hook-response:resolved"),
          type: "runtime-request.updated",
          threadId,
          occurredAt: now,
          payload: {
            id: requestId,
            nodeId: NodeId.make("node-hook-response"),
            providerTurnId: null,
            nativeRequestRef: null,
            kind: "command",
            status: "resolved",
            responseCapability: { type: "live", providerSessionId },
            createdAt: now,
            resolvedAt: now,
          },
        },
      ],
    });
    yield* service.respond({
      threadId,
      providerSessionId,
      requestId,
      decision: input.decision,
      feedback: "Use a local command.",
    });

    assert.deepEqual(yield* Fiber.join(response), input.response);
  }).pipe(Effect.provide(layerTest)),
);
