import { ProviderSessionId, RuntimeRequestId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { HookApprovalRequestId } from "@t3tools/contracts/hookApproval";
import {
  PendingApprovalDetailsError,
  type PendingApprovalDetails,
  type PendingApprovalDetailsInput,
} from "@t3tools/contracts/orchestrationV2";
import {
  ProviderApprovalDecision,
  ProviderUserInputAnswers,
} from "@t3tools/contracts/providerPolicy";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ProjectionStore from "./ProjectionStore.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as HookApprovalRegistry from "../hooks/HookApprovalRegistry.ts";

export class RuntimeRequestResponseExecutionError extends Schema.TaggedError<RuntimeRequestResponseExecutionError>()(
  "RuntimeRequestResponseExecutionError",
  {
    reason: Schema.Literals([
      "request-missing",
      "request-not-ready",
      "request-not-resumable",
      "provider-session-not-active",
      "unexpected-failure",
    ]),
    threadId: ThreadId,
    providerSessionId: ProviderSessionId,
    requestId: RuntimeRequestId,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "request-missing":
        return `Runtime request ${this.requestId} no longer exists on thread ${this.threadId}.`;
      case "request-not-ready":
        return `Runtime request ${this.requestId} on thread ${this.threadId} is not ready for response execution.`;
      case "request-not-resumable":
        return `Runtime request ${this.requestId} on thread ${this.threadId} is not resumable on provider session ${this.providerSessionId}.`;
      case "provider-session-not-active":
        return `Provider session ${this.providerSessionId} is not active for runtime request ${this.requestId} on thread ${this.threadId}.`;
      case "unexpected-failure":
        return `Failed to respond to runtime request ${this.requestId} on thread ${this.threadId} via provider session ${this.providerSessionId}.`;
    }
  }
}

const isRuntimeRequestResponseExecutionError = Schema.is(RuntimeRequestResponseExecutionError);

export interface RuntimeRequestServiceV2Shape {
  readonly getPendingApproval: (
    input: PendingApprovalDetailsInput,
  ) => Effect.Effect<PendingApprovalDetails, PendingApprovalDetailsError>;
  readonly respond: (input: {
    readonly threadId: ThreadId;
    readonly providerSessionId: ProviderSessionId;
    readonly requestId: RuntimeRequestId;
    readonly decision?: ProviderApprovalDecision;
    readonly feedback?: string;
    readonly answers?: ProviderUserInputAnswers;
  }) => Effect.Effect<void, RuntimeRequestResponseExecutionError>;
}

export class RuntimeRequestServiceV2 extends Context.Service<
  RuntimeRequestServiceV2,
  RuntimeRequestServiceV2Shape
>()("t3/orchestration-v2/RuntimeRequestService/RuntimeRequestServiceV2") {}

export const layer: Layer.Layer<
  RuntimeRequestServiceV2,
  never,
  ProjectionStore.ProjectionStoreV2 | ProviderSessionManager.ProviderSessionManagerV2
> = Layer.effect(
  RuntimeRequestServiceV2,
  Effect.gen(function* () {
    const projections = yield* ProjectionStore.ProjectionStoreV2;
    const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
    const hookApprovals = yield* Effect.serviceOption(HookApprovalRegistry.HookApprovalRegistry);

    return RuntimeRequestServiceV2.of({
      getPendingApproval: Effect.fn("RuntimeRequestService.getPendingApproval")(
        function* (input) {
          const thread = yield* projections.getThread(input.threadId);
          if (thread.deletedAt !== null) return null;
          const { request, item } = yield* projections.getRuntimeResponseContext(
            input.threadId,
            input.requestId,
          );
          if (
            request?.status !== "pending" ||
            request.id !== input.requestId ||
            request.kind === "user_input" ||
            item?.type !== "approval_request" ||
            item.requestId !== input.requestId ||
            item.threadId !== input.threadId
          ) {
            return null;
          }
          return { request, item };
        },
        (effect, input) =>
          effect.pipe(
            Effect.mapError((cause) => new PendingApprovalDetailsError({ ...input, cause })),
          ),
      ),
      respond: Effect.fn("RuntimeRequestService.respond")(
        function* (input) {
          const request = yield* projections.getRuntimeRequest(input.threadId, input.requestId);
          if (request === undefined) {
            return yield* new RuntimeRequestResponseExecutionError({
              reason: "request-missing",
              threadId: input.threadId,
              providerSessionId: input.providerSessionId,
              requestId: input.requestId,
            });
          }
          // Dispatch persists resolution before this effect runs; pending requests are not executable.
          if (request.status !== "resolved") {
            return yield* new RuntimeRequestResponseExecutionError({
              reason: "request-not-ready",
              threadId: input.threadId,
              providerSessionId: input.providerSessionId,
              requestId: input.requestId,
            });
          }
          if (
            request.responseCapability.type !== "live" ||
            request.responseCapability.providerSessionId !== input.providerSessionId
          ) {
            return yield* new RuntimeRequestResponseExecutionError({
              reason: "request-not-resumable",
              threadId: input.threadId,
              providerSessionId: input.providerSessionId,
              requestId: input.requestId,
            });
          }
          if (input.requestId.startsWith("custom-hook:")) {
            const decision =
              input.decision === "accept"
                ? "allow"
                : input.decision === "acceptForSession"
                  ? "allow-session"
                  : input.decision === "decline"
                    ? "deny"
                    : undefined;
            if (
              Option.isNone(hookApprovals) ||
              decision === undefined ||
              !(yield* hookApprovals.value.respond({
                requestId: HookApprovalRequestId.make(input.requestId.slice("custom-hook:".length)),
                decision,
                ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
              }))
            ) {
              return yield* new RuntimeRequestResponseExecutionError({
                reason: "request-not-ready",
                threadId: input.threadId,
                providerSessionId: input.providerSessionId,
                requestId: input.requestId,
              });
            }
            return;
          }
          const session = yield* sessions.get(input.providerSessionId);
          if (Option.isNone(session)) {
            return yield* new RuntimeRequestResponseExecutionError({
              reason: "provider-session-not-active",
              threadId: input.threadId,
              providerSessionId: input.providerSessionId,
              requestId: input.requestId,
            });
          }
          yield* session.value.respondToRuntimeRequest({
            requestId: input.requestId,
            ...(input.decision === undefined ? {} : { decision: input.decision }),
            ...(input.feedback === undefined ? {} : { feedback: input.feedback }),
            ...(input.answers === undefined ? {} : { answers: input.answers }),
          });
        },
        (effect, input) =>
          effect.pipe(
            Effect.mapError((cause) =>
              isRuntimeRequestResponseExecutionError(cause)
                ? cause
                : new RuntimeRequestResponseExecutionError({
                    reason: "unexpected-failure",
                    threadId: input.threadId,
                    providerSessionId: input.providerSessionId,
                    requestId: input.requestId,
                    cause,
                  }),
            ),
          ),
      ),
    });
  }),
);
