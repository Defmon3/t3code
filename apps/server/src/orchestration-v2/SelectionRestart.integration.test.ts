import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  GitRefName,
  MessageId,
  ProjectId,
  ProviderThreadId,
  ProviderTurnId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  type OrchestrationV2ProviderCapabilities,
  type OrchestrationV2ProviderSession,
  type OrchestrationV2ProviderThread,
} from "@t3tools/contracts/orchestrationV2";
import { type Project } from "@t3tools/contracts/project";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";

import { CodexProviderCapabilities } from "./Adapters/CodexAdapterSupport.ts";
import * as EffectWorker from "./EffectWorker.ts";
import * as EventSink from "./EventSink.ts";
import * as Orchestrator from "./Orchestrator.ts";
import * as ProviderSessionManager from "./ProviderSessionManager.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ProviderReplayHarness from "../../testkit/ProviderReplayHarness.ts";
import { checkpointWorkspace } from "@t3tools/provider-testing/replayWorkspace";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const driver = ProviderDriverKind.make("codex");
const providerInstanceId = ProviderInstanceId.make("codex-restart-test");
const initialSelection = {
  instanceId: providerInstanceId,
  model: "restart-model-a",
} satisfies ModelSelection;
const replacementSelection = {
  instanceId: providerInstanceId,
  model: "restart-model-b",
} satisfies ModelSelection;
const seedSelection = {
  instanceId: providerInstanceId,
  model: "seed-model",
} satisfies ModelSelection;
const pooledCapabilities: OrchestrationV2ProviderCapabilities = CodexProviderCapabilities;
const exclusiveCapabilities: OrchestrationV2ProviderCapabilities = {
  ...CodexProviderCapabilities,
  sessions: {
    ...CodexProviderCapabilities.sessions,
    supportsMultipleProviderThreadsPerSession: false,
    supportsModelSwitchInSession: false,
  },
};

interface ActiveTurn {
  readonly input: ProviderAdapter.ProviderAdapterTurnInput;
  readonly providerTurnId: ProviderTurnId;
}

it.live.each(["exclusive", "shared"] as const)(
  "interrupts a running %s session and starts its queued continuation in the new workspace",
  (mode) =>
    Effect.scoped(
      Effect.gen(function* () {
        const cwd = yield* checkpointWorkspace(`workspace-change-before-${mode}`);
        const nextCwd = yield* checkpointWorkspace(`workspace-change-after-${mode}`);
        const threadId = ThreadId.make(`thread:workspace-change-running-${mode}`);
        const state = yield* Ref.make<RestartAdapterState>({
          activeTurn: null,
          opened: [],
          started: [],
          closedSessionCount: 0,
          failedReplacementOpen: true,
        });
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const eventSink = yield* EventSink.EventSinkV2;
          yield* orchestrator.dispatch({
            type: "thread.create",
            createdBy: "user",
            creationSource: "web",
            commandId: CommandId.make("workspace-change:create"),
            threadId,
            projectId: ProjectId.make("project:workspace-change"),
            title: "Workspace change",
            modelSelection: initialSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: cwd,
          });
          const running = yield* eventSink.stream({ threadId }).pipe(
            Stream.filter(
              (stored) =>
                stored.event.type === "provider-turn.updated" &&
                stored.event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          const send = (id: string, dispatchMode: "start_immediately" | "queue_after_active") =>
            orchestrator.dispatch({
              type: "message.dispatch",
              createdBy: "user",
              creationSource: "web",
              commandId: CommandId.make(`workspace-change:${id}`),
              threadId,
              messageId: MessageId.make(`workspace-change:${id}`),
              text: id,
              attachments: [],
              modelSelection: initialSelection,
              dispatchMode: { type: dispatchMode },
            });
          yield* send("first", "start_immediately");
          yield* Fiber.join(running);
          yield* worker.drain();
          yield* send("continuation", "queue_after_active");
          const queuedRun = (yield* orchestrator.getThreadProjection(threadId)).runs[1];
          if (queuedRun === undefined) return yield* Effect.die("queued continuation is missing");
          const resumed = yield* eventSink.stream({ threadId }).pipe(
            Stream.filter(
              (stored) =>
                stored.event.type === "provider-turn.updated" &&
                stored.event.runId === queuedRun.id &&
                stored.event.payload.status === "running",
            ),
            Stream.take(1),
            Stream.runDrain,
            Effect.forkScoped,
          );
          yield* orchestrator.dispatch({
            type: "thread.metadata.update",
            commandId: CommandId.make("workspace-change:bind"),
            threadId,
            expectedWorktreePath: cwd,
            worktreePath: nextCwd,
          });
          yield* worker.drain();
          const projection = yield* orchestrator.getThreadProjection(threadId);
          assert.equal(projection.runs[0]?.status, "interrupted");
          yield* Fiber.join(resumed);
          yield* worker.drain();
          assert.deepEqual(
            (yield* Ref.get(state)).started.map((turn) => turn.cwd),
            [cwd, nextCwd],
          );
          assert.equal((yield* Ref.get(state)).closedSessionCount, mode === "exclusive" ? 1 : 0);
        }).pipe(
          Effect.provide(
            ProviderReplayHarness.layerWithRegistry(
              { name: "workspace-change-running" },
              ProviderAdapterRegistry.layerSingle(
                makeRestartAdapter(
                  state,
                  mode === "exclusive" ? exclusiveCapabilities : pooledCapabilities,
                  initialSelection.instanceId,
                  false,
                ),
              ),
            ),
          ),
        );
      }),
    ),
);

it.live.each([
  { repository: "vladscoffeapp1/argus", hasInstructions: true },
  { repository: "example/other", hasInstructions: false },
  { repository: null, hasInstructions: false },
])("gives a worktree thread the matching project instructions ($repository)", (input) =>
  Effect.scoped(
    Effect.gen(function* () {
      const name = `worktree-project-instructions-${input.repository?.replaceAll("/", "-") ?? "no-repository"}`;
      const cwd = yield* checkpointWorkspace(`${name}-worktree`);
      const workspaceRoot = yield* checkpointWorkspace(`${name}-root`);
      const threadId = ThreadId.make(name);
      const projectId = ProjectId.make(`project:${name}`);
      const at = "2026-03-24T00:00:00.000Z";
      const project: Project = {
        id: projectId,
        title: "Project instructions",
        workspaceRoot,
        repositoryIdentity:
          input.repository === null
            ? null
            : {
                canonicalKey: `github.com/${input.repository}`,
                locator: {
                  source: "git-remote",
                  remoteName: GitRefName.make("origin"),
                  remoteUrl: `https://github.com/${input.repository}.git`,
                },
              },
        defaultModelSelection: seedSelection,
        scripts: [],
        createdAt: at,
        updatedAt: at,
        deletedAt: null,
      };
      const state = yield* Ref.make<RestartAdapterState>({
        activeTurn: null,
        opened: [],
        started: [],
        closedSessionCount: 0,
        failedReplacementOpen: true,
      });
      yield* Effect.gen(function* () {
        const orchestrator = yield* Orchestrator.OrchestratorV2;
        const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
        yield* orchestrator.dispatch({
          type: "thread.create",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${name}:create`),
          threadId,
          projectId,
          title: "Project instructions",
          modelSelection: seedSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: cwd,
        });
        const completed = yield* orchestrator.streamDomainEvents.pipe(
          Stream.filter(
            (event) =>
              event.threadId === threadId &&
              event.type === "run.updated" &&
              (event.payload.status === "completed" || event.payload.status === "failed"),
          ),
          Stream.take(1),
          Stream.runDrain,
          Effect.forkScoped,
        );
        yield* orchestrator.dispatch({
          type: "message.dispatch",
          createdBy: "user",
          creationSource: "web",
          commandId: CommandId.make(`${name}:send`),
          threadId,
          messageId: MessageId.make(`${name}:send`),
          text: "Continue",
          attachments: [],
          modelSelection: seedSelection,
          dispatchMode: { type: "start_immediately" },
        });
        yield* worker.drain();
        yield* Fiber.join(completed);
        yield* worker.drain();
        assert.equal(
          (yield* orchestrator.getThreadProjection(threadId)).runs.at(-1)?.status,
          "completed",
        );
        const started = (yield* Ref.get(state)).started;
        assert.lengthOf(started, 1);
        const projectInstructions = started[0]?.projectInstructions;
        if (input.hasInstructions) {
          if (projectInstructions === undefined)
            throw new Error("Project instructions are missing.");
          assert.match(projectInstructions, /^## Argus\n/);
        } else {
          assert.isUndefined(projectInstructions);
        }
      }).pipe(
        Effect.provide(
          ProviderReplayHarness.layerWithRegistry(
            { name },
            ProviderAdapterRegistry.layerSingle(makeRestartAdapter(state)),
            { projectService: { getById: () => Effect.succeedSome(project) } },
          ),
        ),
      );
    }),
  ),
);

interface RestartAdapterState {
  readonly activeTurn: ActiveTurn | null;
  readonly opened: ReadonlyArray<{
    readonly model: string | null;
    readonly cwd: string | null;
  }>;
  readonly started: ReadonlyArray<{
    readonly model: string;
    readonly cwd: string | null;
    readonly attemptId: string;
    readonly projectInstructions?: string;
  }>;
  readonly closedSessionCount: number;
  readonly failedReplacementOpen: boolean;
}

function makeRestartAdapter(
  state: Ref.Ref<RestartAdapterState>,
  sessionCapabilities: OrchestrationV2ProviderCapabilities = pooledCapabilities,
  providerInstanceId = initialSelection.instanceId,
  publishInterrupt = true,
): ProviderAdapter.ProviderAdapter["Service"] {
  return {
    instanceId: providerInstanceId,
    driver,
    getCapabilities: () => Effect.succeed(sessionCapabilities),
    planSelectionTransition: ({ current, target }) =>
      Effect.succeed(
        current.model === target.model
          ? ({ type: "apply_on_next_turn" } as const)
          : ({ type: "restart_session" } as const),
      ),
    openSession: (sessionInput) =>
      Effect.gen(function* () {
        const failThisOpen = yield* Ref.modify(state, (current) => {
          const shouldFail =
            sessionInput.modelSelection.model === replacementSelection.model &&
            !current.failedReplacementOpen;
          return [
            shouldFail,
            {
              ...current,
              failedReplacementOpen: current.failedReplacementOpen || shouldFail,
              opened: [
                ...current.opened,
                {
                  model: sessionInput.modelSelection.model,
                  cwd: sessionInput.runtimePolicy.cwd,
                },
              ],
            },
          ] as const;
        });
        if (failThisOpen) {
          return yield* new ProviderAdapter.ProviderAdapterOpenSessionError({
            driver,
            providerSessionId: sessionInput.providerSessionId,
            cause: "simulated replacement open failure",
          });
        }

        const events = yield* Queue.unbounded<ProviderAdapter.ProviderAdapterEvent>();
        const now = yield* DateTime.now;
        const providerSession: OrchestrationV2ProviderSession = {
          id: sessionInput.providerSessionId,
          driver,
          providerInstanceId,
          status: "ready",
          cwd: sessionInput.runtimePolicy.cwd ?? "/fallback",
          model: sessionInput.modelSelection.model,
          capabilities: sessionCapabilities,
          createdAt: now,
          updatedAt: now,
          lastError: null,
        };
        yield* Effect.addFinalizer(() =>
          Ref.update(state, (current) => ({
            ...current,
            closedSessionCount: current.closedSessionCount + 1,
          })),
        );

        const publishTerminal = (active: ActiveTurn, status: "completed" | "interrupted") =>
          Effect.gen(function* () {
            const occurredAt = yield* DateTime.now;
            yield* Queue.offer(events, {
              type: "provider_turn.updated",
              driver,
              providerTurn: {
                id: active.providerTurnId,
                providerThreadId: active.input.providerThread.id,
                nodeId: active.input.rootNodeId,
                runAttemptId: active.input.attemptId,
                nativeTurnRef: {
                  driver,
                  nativeId: `native:${active.providerTurnId}`,
                  strength: "strong",
                },
                ordinal: active.input.providerTurnOrdinal,
                status,
                startedAt: occurredAt,
                completedAt: occurredAt,
              },
            });
            yield* Queue.offer(events, {
              type: "turn.terminal",
              driver,
              providerThreadId: active.input.providerThread.id,
              providerTurnId: active.providerTurnId,
              runOrdinal: active.input.runOrdinal,
              status,
              failure: null,
              threadDisposition: "reusable",
            });
          });

        return {
          instanceId: providerInstanceId,
          driver,
          providerSessionId: sessionInput.providerSessionId,
          providerSession,
          events: Stream.fromQueue(events),
          ensureThread: (threadInput) =>
            Effect.gen(function* () {
              const createdAt = yield* DateTime.now;
              return {
                id: ProviderThreadId.make(`provider-thread:${threadInput.threadId}`),
                driver,
                providerInstanceId,
                providerSessionId: sessionInput.providerSessionId,
                appThreadId: threadInput.threadId,
                ownerNodeId: null,
                nativeThreadRef: {
                  driver,
                  nativeId: `native-thread:${threadInput.threadId}`,
                  strength: "strong",
                },
                nativeConversationHeadRef: null,
                status: "idle",
                firstRunOrdinal: null,
                lastRunOrdinal: null,
                handoffIds: [],
                forkedFrom: null,
                createdAt,
                updatedAt: createdAt,
              } satisfies OrchestrationV2ProviderThread;
            }),
          resumeThread: ({ providerThread }) => Effect.succeed(providerThread),
          startTurn: (input) =>
            Effect.gen(function* () {
              yield* Ref.update(state, (current) => ({
                ...current,
                started: [
                  ...current.started,
                  {
                    model: input.modelSelection.model,
                    cwd: input.runtimePolicy.cwd,
                    attemptId: input.attemptId,
                    ...(input.projectInstructions === undefined
                      ? {}
                      : { projectInstructions: input.projectInstructions }),
                  },
                ],
              }));
              const active = {
                input,
                providerTurnId: ProviderTurnId.make(`provider-turn:${input.attemptId}`),
              } satisfies ActiveTurn;
              if (input.modelSelection.model === initialSelection.model) {
                const occurredAt = yield* DateTime.now;
                yield* Ref.update(state, (current) => ({ ...current, activeTurn: active }));
                yield* Queue.offer(events, {
                  type: "provider_turn.updated",
                  driver,
                  providerTurn: {
                    id: active.providerTurnId,
                    providerThreadId: input.providerThread.id,
                    nodeId: input.rootNodeId,
                    runAttemptId: input.attemptId,
                    nativeTurnRef: {
                      driver,
                      nativeId: `native:${active.providerTurnId}`,
                      strength: "strong",
                    },
                    ordinal: input.providerTurnOrdinal,
                    status: "running",
                    startedAt: occurredAt,
                    completedAt: null,
                  },
                });
                return;
              }
              yield* publishTerminal(active, "completed");
            }),
          steerTurn: () => Effect.void,
          interruptTurn: () =>
            Effect.gen(function* () {
              const active = (yield* Ref.get(state)).activeTurn;
              if (active !== null) {
                if (!publishInterrupt) {
                  yield* Ref.update(state, (current) => ({ ...current, activeTurn: null }));
                  return;
                }
                const updatedAt = yield* DateTime.now;
                yield* Queue.offer(events, {
                  type: "provider_thread.updated",
                  driver,
                  providerThread: {
                    ...active.input.providerThread,
                    status: "idle",
                    updatedAt,
                  },
                });
                yield* publishTerminal(active, "interrupted");
                yield* Ref.update(state, (current) => ({ ...current, activeTurn: null }));
              }
            }),
          respondToRuntimeRequest: () => Effect.void,
          readThreadSnapshot: () => Effect.die("unused readThreadSnapshot"),
          rollbackThread: () => Effect.die("unused rollbackThread"),
          forkThread: () => Effect.die("unused forkThread"),
        };
      }),
  };
}

it.effect.each(["immediate", "queued"] as const)(
  "resumes existing shared Codex chats in separate sessions when hook approvals require isolation (%s)",
  (mode) =>
    Effect.scoped(
      Effect.gen(function* () {
        const name = `shared-codex-hook-session-recovery-${mode}`;
        const cwd = yield* checkpointWorkspace(name);
        const state = yield* Ref.make<RestartAdapterState>({
          activeTurn: null,
          opened: [],
          started: [],
          closedSessionCount: 0,
          failedReplacementOpen: true,
        });
        const isolated = yield* Ref.make(false);
        const pooledAdapter = makeRestartAdapter(state, pooledCapabilities);
        const isolatedAdapter = makeRestartAdapter(state, exclusiveCapabilities);
        const adapter: ProviderAdapter.ProviderAdapter["Service"] = {
          ...pooledAdapter,
          getCapabilities: () =>
            Ref.get(isolated).pipe(
              Effect.flatMap((enabled) =>
                (enabled ? isolatedAdapter : pooledAdapter).getCapabilities(),
              ),
            ),
          openSession: (input) =>
            Ref.get(isolated).pipe(
              Effect.flatMap((enabled) =>
                (enabled ? isolatedAdapter : pooledAdapter).openSession(input),
              ),
            ),
        };
        yield* Effect.gen(function* () {
          const orchestrator = yield* Orchestrator.OrchestratorV2;
          const worker = yield* EffectWorker.OrchestrationEffectWorkerV2;
          const sessions = yield* ProviderSessionManager.ProviderSessionManagerV2;
          const eventSink = yield* EventSink.EventSinkV2;
          const threadIds = [ThreadId.make(`${name}:a`), ThreadId.make(`${name}:b`)];
          const dispatch = (threadId: ThreadId, step: string) =>
            Effect.gen(function* () {
              const terminal = yield* orchestrator.streamDomainEvents.pipe(
                Stream.filter(
                  (event) =>
                    event.threadId === threadId &&
                    event.type === "run.updated" &&
                    (event.payload.status === "completed" || event.payload.status === "failed"),
                ),
                Stream.take(1),
                Stream.runDrain,
                Effect.forkScoped,
              );
              if (mode === "queued" && step === "after-upgrade") {
                yield* orchestrator.dispatch({
                  type: "queue.resume",
                  commandId: CommandId.make(`${threadId}:resume`),
                  threadId,
                });
              } else {
                yield* orchestrator.dispatch({
                  type: "message.dispatch",
                  createdBy: "user",
                  creationSource: "web",
                  commandId: CommandId.make(`${threadId}:${step}`),
                  threadId,
                  messageId: MessageId.make(`${threadId}:${step}`),
                  text: step,
                  attachments: [],
                  modelSelection: seedSelection,
                  dispatchMode: { type: "start_immediately" },
                });
              }
              yield* worker.drain();
              yield* Fiber.join(terminal);
              yield* worker.drain();
              const projection = yield* orchestrator.getThreadProjection(threadId);
              assert.equal(projection.runs.at(-1)?.status, "completed");
              return projection;
            });
          const before = [];
          for (const threadId of threadIds) {
            yield* orchestrator.dispatch({
              type: "thread.create",
              createdBy: "user",
              creationSource: "web",
              commandId: CommandId.make(`${threadId}:create`),
              threadId,
              projectId: ProjectId.make(`project:${name}`),
              title: name,
              modelSelection: seedSelection,
              runtimeMode: "full-access",
              interactionMode: "default",
              branch: null,
              worktreePath: cwd,
            });
            before.push(yield* dispatch(threadId, "before-upgrade"));
            if (mode === "queued") {
              yield* orchestrator.dispatch({
                type: "message.dispatch",
                createdBy: "user",
                creationSource: "web",
                commandId: CommandId.make(`${threadId}:after-upgrade`),
                threadId,
                messageId: MessageId.make(`${threadId}:after-upgrade`),
                text: "after-upgrade",
                attachments: [],
                modelSelection: seedSelection,
                dispatchMode: { type: "defer_start" },
              });
              const queuedProjection = yield* orchestrator.getThreadProjection(threadId);
              const queuedRun = queuedProjection.runs.at(-1);
              assert.isDefined(queuedRun);
              const occurredAt = yield* DateTime.now;
              yield* eventSink.write({
                events: [
                  {
                    id: EventId.make(`${threadId}:queue-held`),
                    type: "run.updated",
                    threadId,
                    runId: queuedRun.id,
                    providerInstanceId,
                    occurredAt,
                    payload: { ...queuedRun, status: "queued", queueHeld: true },
                  },
                ],
              });
            }
          }
          const sharedSessionId = before[0]?.providerThreads[0]?.providerSessionId;
          assert.isDefined(sharedSessionId);
          assert.equal(before[1]?.providerThreads[0]?.providerSessionId, sharedSessionId);
          yield* sessions.shutdown;
          yield* Ref.set(isolated, true);

          const recovered = [];
          for (const [index, threadId] of threadIds.entries()) {
            const projection = yield* dispatch(threadId, "after-upgrade");
            const providerThread = projection.providerThreads[0];
            assert.notEqual(providerThread?.providerSessionId, sharedSessionId);
            assert.deepEqual(
              providerThread?.nativeThreadRef,
              before[index]?.providerThreads[0]?.nativeThreadRef,
            );
            assert.equal(providerThread?.id, before[index]?.providerThreads[0]?.id);
            assert.lengthOf(projection.messages, 2);
            recovered.push(providerThread?.providerSessionId);
            const continued = yield* dispatch(threadId, "continue-isolated-session");
            assert.equal(
              continued.providerThreads[0]?.providerSessionId,
              providerThread?.providerSessionId,
            );
          }
          assert.notEqual(recovered[0], recovered[1]);
          assert.lengthOf((yield* Ref.get(state)).opened, 3);
        }).pipe(
          Effect.provide(
            ProviderReplayHarness.layerWithRegistry(
              { name },
              ProviderAdapterRegistry.layerSingle(adapter),
            ),
          ),
        );
      }),
    ),
);
