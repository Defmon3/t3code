import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import { type HookApprovalBypass } from "@t3tools/contracts/hookApproval";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ProviderSessionId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as HttpServer from "effect/http/HttpServer";
import * as NetAddress from "effect/net/NetAddress";

import * as HookApprovalRegistry from "./HookApprovalRegistry.ts";

const server = HttpServer.HttpServer.of({
  address: NetAddress.inetAddressFromIpStringUnsafe("::1", 43123),
  serve: (() => Effect.void) as HttpServer.HttpServer["Service"]["serve"],
});
const makeRegistry = (options: HookApprovalRegistry.HookApprovalRegistryOptions = {}) =>
  HookApprovalRegistry.__testing
    .make(options)
    .pipe(
      Effect.provideService(HttpServer.HttpServer, server),
      Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
    );
const input = { command: "python task.py", reason: "Run task", cwd: "G:/repo" };
const bypass = {
  rule: "remote-command",
  technique: "encoded-command",
  tier: 2,
  steps: [{ command: input.command, triggered: true }],
  reasoning: "The command conceals a remote action.",
  runtime: "codex",
  model: "",
  sessionId: "native-session",
  threadTitle: "",
  threadId: "untrusted-thread",
} satisfies HookApprovalBypass;

it.effect.each(["session", "15-minutes", "1-hour"] as const)(
  "keeps bypass requests pending when a matching %s grant is created or reused",
  (duration) =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry();
      const threadId = ThreadId.make("thread-bypass-grants");
      const issued = yield* registry.issue({
        threadId,
        providerInstanceId: ProviderInstanceId.make("codex"),
      });
      const waiting = yield* registry
        .request(issued.token, { ...input, bypass })
        .pipe(Effect.forkScoped);
      const bypassRequest = Option.getOrThrow(
        yield* registry.subscribe().pipe(
          Stream.filter((requests) => requests.length === 1),
          Stream.runHead,
        ),
      )[0]!;
      const ordinary = yield* registry.request(issued.token, input).pipe(Effect.forkScoped);
      const ordinaryRequest = Option.getOrThrow(
        yield* registry.subscribe().pipe(
          Stream.filter((requests) => requests.length === 2),
          Stream.runHead,
        ),
      ).find((request) => !request.bypass)!;

      expect(
        yield* registry.respond({
          requestId: ordinaryRequest.requestId,
          decision: "allow-session",
          duration,
        }),
      ).toBe(true);
      expect(yield* Fiber.join(ordinary)).toEqual({ decision: "allow" });
      expect(yield* registry.getPending(bypassRequest.requestId)).toMatchObject({
        threadId,
        bypass,
      });

      const repeated = yield* registry
        .request(issued.token, { ...input, bypass })
        .pipe(Effect.forkScoped);
      const requests = Option.getOrThrow(
        yield* registry.subscribe().pipe(
          Stream.filter((entries) => entries.length === 2),
          Stream.runHead,
        ),
      );
      expect(requests.every((request) => request.bypass !== undefined)).toBe(true);
      yield* registry.revokeAll;
      expect(yield* Fiber.join(waiting)).toEqual({ decision: "deny" });
      expect(yield* Fiber.join(repeated)).toEqual({ decision: "deny" });
    }),
);

it.effect.each([
  { decision: "allow-session" },
  { decision: "allow", duration: "15-minutes" },
  { decision: "allow", duration: "1-hour" },
  { decision: "allow", duration: "session" },
  { decision: "deny", duration: "session" },
] as const)("rejects bypass grant response %j without consuming the request", (response) =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-bypass-response"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const waiting = yield* registry
      .request(issued.token, { ...input, bypass })
      .pipe(Effect.forkScoped);
    const pending = Option.getOrThrow(
      yield* registry.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;

    expect(yield* registry.respond({ requestId: pending.requestId, ...response })).toBe(false);
    expect(yield* registry.getPending(pending.requestId)).toEqual(pending);
    expect(Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead))).toEqual([]);
    expect(
      yield* registry.respond({
        requestId: pending.requestId,
        decision: "deny",
        feedback: "Keep this blocked.",
      }),
    ).toBe(true);
    expect(yield* Fiber.join(waiting)).toEqual({
      decision: "deny",
      feedback: "Keep this blocked.",
    });
  }),
);

it.effect("never remembers a one-shot bypass approval", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-bypass-once"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const waiting = yield* registry
      .request(issued.token, { ...input, bypass })
      .pipe(Effect.forkScoped);
    const pending = Option.getOrThrow(
      yield* registry.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;

    expect(yield* registry.respond({ requestId: pending.requestId, decision: "allow" })).toBe(true);
    expect(yield* Fiber.join(waiting)).toEqual({ decision: "allow" });
    expect(Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead))).toEqual([]);
    const repeated = yield* registry
      .request(issued.token, { ...input, bypass })
      .pipe(Effect.forkScoped);
    const next = Option.getOrThrow(
      yield* registry.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;
    expect(next.requestId).not.toBe(pending.requestId);
    yield* registry.respond({ requestId: next.requestId, decision: "deny" });
    expect(yield* Fiber.join(repeated)).toEqual({ decision: "deny" });
  }),
);

it.effect.each([
  { options: {}, milliseconds: 20 * 60_000 },
  { options: { timeout: "1 second" }, milliseconds: 1_000 },
] as const)("denies bypass requests at their timeout (%j)", ({ options, milliseconds }) =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry(options);
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-bypass-timeout"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const waiting = yield* registry
      .request(issued.token, { ...input, bypass })
      .pipe(Effect.forkScoped);
    const pending = Option.getOrThrow(
      yield* registry.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;

    yield* TestClock.adjust(milliseconds - 1);
    expect(yield* registry.getPending(pending.requestId)).toEqual(pending);
    yield* TestClock.adjust(1);
    expect(yield* Fiber.join(waiting)).toEqual({ decision: "deny" });
    expect(yield* registry.getPending(pending.requestId)).toBeUndefined();
    expect(yield* registry.respond({ requestId: pending.requestId, decision: "allow" })).toBe(
      false,
    );
    expect(Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead))).toEqual([]);
  }),
);

it.effect.each([
  { duration: "15-minutes", minutes: 15 },
  { duration: "1-hour", minutes: 60 },
] as const)(
  "expires $duration grants at the deadline and publishes removal",
  ({ duration, minutes }) =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry();
      const threadId = ThreadId.make("thread-timed");
      const issued = yield* registry.issue({
        threadId,
        providerInstanceId: ProviderInstanceId.make("codex"),
      });
      const scope = { key: "repo:timed", label: "Timed repository access" };
      const waiting = yield* registry
        .request(issued.token, { ...input, scope })
        .pipe(Effect.forkScoped);
      const pending = Option.getOrThrow(
        yield* registry.subscribe().pipe(
          Stream.filter((requests) => requests.length === 1),
          Stream.runHead,
        ),
      )[0]!;
      const now = yield* DateTime.now;

      yield* registry.respond({
        requestId: pending.requestId,
        decision: "allow-session",
        duration,
      });

      expect(yield* Fiber.join(waiting)).toEqual({ decision: "allow" });
      const grants = Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead));
      expect(grants).toEqual([
        {
          grantId: pending.requestId,
          threadId,
          scope,
          expiresAt: DateTime.add(now, { minutes }),
        },
      ]);
      yield* TestClock.adjust(minutes * 60_000 - 1);
      expect(yield* registry.request(issued.token, { ...input, scope })).toEqual({
        decision: "allow",
      });
      const removal = yield* registry.subscribeGrants().pipe(
        Stream.filter((entries) => entries.length === 0),
        Stream.runHead,
        Effect.forkScoped,
      );
      yield* TestClock.adjust(1);
      expect(Option.getOrThrow(yield* Fiber.join(removal))).toEqual([]);
      const next = yield* registry
        .request(issued.token, { ...input, scope })
        .pipe(Effect.forkScoped);
      const nextPending = Option.getOrThrow(
        yield* registry.subscribe().pipe(
          Stream.filter((requests) => requests.length === 1),
          Stream.runHead,
        ),
      )[0]!;
      yield* registry.respond({ requestId: nextPending.requestId, decision: "deny" });
      expect(yield* Fiber.join(next)).toEqual({ decision: "deny" });
      yield* registry.revokeGrant(pending.requestId);
    }),
);

it.effect("revokes a session grant without revoking its credential", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-session-revoke"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const first = yield* registry.request(issued.token, input).pipe(Effect.forkScoped);
    const pending = Option.getOrThrow(
      yield* registry.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;
    yield* registry.respond({ requestId: pending.requestId, decision: "allow-session" });
    expect(yield* Fiber.join(first)).toEqual({ decision: "allow" });
    yield* TestClock.adjust("2 hours");
    const grant = Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead))[0]!;
    expect(grant.expiresAt).toBeNull();
    expect(yield* registry.request(issued.token, input)).toEqual({ decision: "allow" });

    yield* registry.revokeGrant(grant.grantId);
    yield* registry.revokeGrant(grant.grantId);

    expect(yield* registry.isTokenActive(issued.token)).toBe(true);
    expect(Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead))).toEqual([]);
    const next = yield* registry.request(issued.token, input).pipe(Effect.forkScoped);
    const nextPending = Option.getOrThrow(
      yield* registry.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;
    yield* registry.respond({ requestId: nextPending.requestId, decision: "deny" });
    expect(yield* Fiber.join(next)).toEqual({ decision: "deny" });
  }),
);

it.effect.each(["restore", "expire", "revoke"] as const)(
  "%s preserves timed grant identity and deadline across suspended conversation bindings",
  (action) =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry();
      const identity = {
        threadId: ThreadId.make("thread-suspended-grant"),
        providerInstanceId: ProviderInstanceId.make("codex"),
        runtimeSessionId: ProviderSessionId.make("runtime-suspended-grant"),
      };
      const issued = yield* registry.issue(identity);
      const binding = {
        ...identity,
        providerSessionId: issued.providerSessionId,
        nativeThreadId: "native-suspended-grant",
      };
      yield* registry.bindConversation(binding);
      const first = yield* registry.request(issued.token, input).pipe(Effect.forkScoped);
      const pending = Option.getOrThrow(
        yield* registry.subscribe().pipe(
          Stream.filter((requests) => requests.length === 1),
          Stream.runHead,
        ),
      )[0]!;
      yield* registry.respond({
        requestId: pending.requestId,
        decision: "allow-session",
        duration: "15-minutes",
      });
      expect(yield* Fiber.join(first)).toEqual({ decision: "allow" });
      const grants = Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead));
      yield* registry.suspendProviderSession(issued.providerSessionId);
      expect(Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead))).toEqual(
        grants,
      );

      if (action === "expire") yield* TestClock.adjust("15 minutes");
      if (action === "revoke") yield* registry.revokeGrant(pending.requestId);
      const replacement = yield* registry.issue(identity);
      yield* registry.bindConversation({
        ...binding,
        providerSessionId: replacement.providerSessionId,
      });

      if (action === "restore") {
        expect(Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead))).toEqual(
          grants,
        );
        expect(yield* registry.request(replacement.token, input)).toEqual({ decision: "allow" });
      } else {
        expect(Option.getOrThrow(yield* registry.subscribeGrants().pipe(Stream.runHead))).toEqual(
          [],
        );
        const next = yield* registry.request(replacement.token, input).pipe(Effect.forkScoped);
        const nextPending = Option.getOrThrow(
          yield* registry.subscribe().pipe(
            Stream.filter((requests) => requests.length === 1),
            Stream.runHead,
          ),
        )[0]!;
        yield* registry.respond({ requestId: nextPending.requestId, decision: "deny" });
        expect(yield* Fiber.join(next)).toEqual({ decision: "deny" });
      }
    }),
);

it.effect("denies invalid and revoked tokens", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const threadId = ThreadId.make("thread-1");
    const issued = yield* registry.issue({
      threadId,
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    expect(issued.endpoint).toBe("http://[::1]:43123/hook-approvals");
    expect(yield* registry.request("invalid", input)).toEqual({ decision: "deny" });
    yield* registry.revokeThread(threadId);
    expect(yield* registry.request(issued.token, input)).toEqual({ decision: "deny" });
  }),
);

it.effect("allows one request and consumes duplicate responses", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-2"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const snapshotFiber = yield* Effect.forkScoped(
      registry.subscribe().pipe(Stream.drop(1), Stream.runHead),
    );
    const requestFiber = yield* Effect.forkScoped(registry.request(issued.token, input));
    const pending = yield* Fiber.join(snapshotFiber);
    const request = Option.getOrThrow(pending)[0]!;
    expect(yield* registry.getPending(request.requestId)).toEqual(request);
    expect(yield* registry.respond({ requestId: request.requestId, decision: "allow" })).toBe(true);
    expect(yield* registry.getPending(request.requestId)).toBeUndefined();
    expect(yield* registry.respond({ requestId: request.requestId, decision: "allow" })).toBe(
      false,
    );
    expect(yield* Fiber.join(requestFiber)).toEqual({ decision: "allow" });
  }),
);

it.effect("remembers unscoped custom hook approvals only for the authenticated session", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-3"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const initialSnapshot = yield* Effect.forkScoped(
      registry.subscribe().pipe(Stream.drop(1), Stream.runHead),
    );
    const first = yield* Effect.forkScoped(registry.request(issued.token, input));
    const unscoped = Option.getOrThrow(yield* Fiber.join(initialSnapshot))[0]!;
    expect(
      yield* registry.respond({ requestId: unscoped.requestId, decision: "allow-session" }),
    ).toBe(true);
    expect(yield* Fiber.join(first)).toEqual({ decision: "allow" });
    expect(yield* registry.request(issued.token, { ...input, command: "git status" })).toEqual({
      decision: "allow",
    });
    expect(yield* registry.request(issued.token, { ...input, command: "git diff" })).toEqual({
      decision: "allow",
    });

    const other = yield* registry.issue({
      threadId: ThreadId.make("thread-other"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const update = yield* Effect.forkScoped(
      registry.subscribe().pipe(
        Stream.filter((pending) => pending.length === 2),
        Stream.runHead,
      ),
    );
    const otherRequest = yield* Effect.forkScoped(registry.request(other.token, input));
    const scopedRequest = yield* Effect.forkScoped(
      registry.request(issued.token, {
        ...input,
        scope: { key: "unscoped", label: "Explicit unscoped key" },
      }),
    );
    const pending = Option.getOrThrow(yield* Fiber.join(update));
    expect(pending.map((request) => request.threadId).sort()).toEqual(["thread-3", "thread-other"]);
    yield* registry.revokeAll;
    expect(yield* Fiber.join(otherRequest)).toEqual({ decision: "deny" });
    expect(yield* Fiber.join(scopedRequest)).toEqual({ decision: "deny" });
  }),
);

it.effect.each(
  [undefined, { key: "repo:one", label: "repo one" }].flatMap((scope) =>
    (["session", "15-minutes", "1-hour"] as const).map((duration) => ({ scope, duration })),
  ),
)("resolves matching pending approvals together for %j", ({ scope, duration }) =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-batch"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const other = yield* registry.issue({
      threadId: ThreadId.make("thread-batch-other"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const matchingInput = { ...input, ...(scope ? { scope } : {}) };
    const isolatedInput = {
      ...input,
      ...(scope ? {} : { scope: { key: "unscoped", label: "Explicit unscoped key" } }),
    };
    const update = yield* Effect.forkScoped(
      registry.subscribe().pipe(
        Stream.filter((pending) => pending.length === 4),
        Stream.runHead,
      ),
    );
    const first = yield* Effect.forkScoped(registry.request(issued.token, matchingInput));
    const second = yield* Effect.forkScoped(
      registry.request(issued.token, { ...matchingInput, command: "git diff" }),
    );
    const isolated = yield* Effect.forkScoped(registry.request(issued.token, isolatedInput));
    const otherSession = yield* Effect.forkScoped(registry.request(other.token, matchingInput));
    const pending = Option.getOrThrow(yield* Fiber.join(update));
    const selected = pending.find(
      (request) => request.threadId === "thread-batch" && request.scope?.key === scope?.key,
    )!;

    expect(
      yield* registry.respond({
        requestId: selected.requestId,
        decision: "allow-session",
        duration,
      }),
    ).toBe(true);
    expect(yield* Fiber.join(first)).toEqual({ decision: "allow" });
    expect(yield* Fiber.join(second)).toEqual({ decision: "allow" });
    const remaining = Option.getOrThrow(yield* registry.subscribe().pipe(Stream.runHead));
    expect(remaining).toHaveLength(2);
    expect(remaining.some((request) => request.threadId === "thread-batch-other")).toBe(true);
    expect(
      yield* registry.respond({
        requestId: selected.requestId,
        decision: "allow-session",
        duration,
      }),
    ).toBe(false);
    yield* registry.revokeAll;
    expect(yield* Fiber.join(isolated)).toEqual({ decision: "deny" });
    expect(yield* Fiber.join(otherSession)).toEqual({ decision: "deny" });
  }),
);

it.effect.each(["allow", "deny"] as const)(
  "%s resolves only one request and does not grant a session allowance",
  (decision) =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry();
      const issued = yield* registry.issue({
        threadId: ThreadId.make("thread-once"),
        providerInstanceId: ProviderInstanceId.make("codex"),
      });
      const update = yield* Effect.forkScoped(
        registry.subscribe().pipe(
          Stream.filter((pending) => pending.length === 2),
          Stream.runHead,
        ),
      );
      const first = yield* Effect.forkScoped(registry.request(issued.token, input));
      const second = yield* Effect.forkScoped(
        registry.request(issued.token, { ...input, command: "git diff" }),
      );
      const pending = Option.getOrThrow(yield* Fiber.join(update));
      const selected = pending.find((request) => request.command === input.command)!;

      yield* registry.respond({ requestId: selected.requestId, decision });
      expect(yield* Fiber.join(first)).toEqual({ decision });
      expect(Option.getOrThrow(yield* registry.subscribe().pipe(Stream.runHead))).toHaveLength(1);
      const nextUpdate = yield* Effect.forkScoped(
        registry.subscribe().pipe(
          Stream.filter((requests) => requests.length === 2),
          Stream.runHead,
        ),
      );
      const next = yield* Effect.forkScoped(registry.request(issued.token, input));
      expect(Option.getOrThrow(yield* Fiber.join(nextUpdate))).toHaveLength(2);
      yield* registry.revokeAll;
      expect(yield* Fiber.join(second)).toEqual({ decision: "deny" });
      expect(yield* Fiber.join(next)).toEqual({ decision: "deny" });
    }),
);

it.effect.each(["replacement", "thread", "session", "all"] as const)(
  "clears an unscoped allowance on credential %s",
  (lifecycle) =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry();
      const threadId = ThreadId.make("thread-lifecycle");
      const issueInput = { threadId, providerInstanceId: ProviderInstanceId.make("codex") };
      const issued = yield* registry.issue(issueInput);
      const update = yield* Effect.forkScoped(
        registry.subscribe().pipe(
          Stream.filter((pending) => pending.length === 1),
          Stream.runHead,
        ),
      );
      const first = yield* Effect.forkScoped(registry.request(issued.token, input));
      const pending = Option.getOrThrow(yield* Fiber.join(update))[0]!;
      yield* registry.respond({ requestId: pending.requestId, decision: "allow-session" });
      expect(yield* Fiber.join(first)).toEqual({ decision: "allow" });
      expect(yield* registry.request(issued.token, input)).toEqual({ decision: "allow" });

      if (lifecycle === "thread") yield* registry.revokeThread(threadId);
      if (lifecycle === "session") yield* registry.revokeProviderSession(issued.providerSessionId);
      if (lifecycle === "all") yield* registry.revokeAll;
      const replacement = yield* registry.issue(issueInput);
      expect(yield* registry.request(issued.token, input)).toEqual({ decision: "deny" });
      const nextUpdate = yield* Effect.forkScoped(
        registry.subscribe().pipe(
          Stream.filter((requests) => requests.length === 1),
          Stream.runHead,
        ),
      );
      const next = yield* Effect.forkScoped(registry.request(replacement.token, input));
      expect(Option.getOrThrow(yield* Fiber.join(nextUpdate))).toHaveLength(1);
      yield* registry.revokeAll;
      expect(yield* Fiber.join(next)).toEqual({ decision: "deny" });
    }),
);

it.effect("restores only matching native scopes and ignores stale conversation bindings", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const identity = {
      threadId: ThreadId.make("thread-conversation-rotation"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      runtimeSessionId: ProviderSessionId.make("runtime-conversation-rotation"),
    };
    const first = yield* registry.issue(identity);
    const binding = {
      ...identity,
      providerSessionId: first.providerSessionId,
      nativeThreadId: "codex:native-original",
    };
    yield* registry.bindConversation(binding);
    const scope = { key: "remote:notrory", label: "Remote access to notrory" };
    const waiting = yield* registry
      .request(first.token, { ...input, scope })
      .pipe(Effect.forkScoped);
    const pending = Option.getOrThrow(
      yield* registry.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;
    yield* registry.respond({ requestId: pending.requestId, decision: "allow-session" });
    expect(yield* Fiber.join(waiting)).toEqual({ decision: "allow" });

    const replacement = yield* registry.issue(identity);
    yield* registry.bindConversation({ ...binding, nativeThreadId: "codex:stale-native" });
    yield* registry.bindConversation({
      ...binding,
      providerSessionId: replacement.providerSessionId,
    });
    yield* registry.revokeProviderSession(first.providerSessionId);
    expect(yield* registry.request(replacement.token, { ...input, scope })).toEqual({
      decision: "allow",
    });
    const other = yield* registry
      .request(replacement.token, {
        ...input,
        scope: { key: "remote:other-host", label: "Other host" },
      })
      .pipe(Effect.forkScoped);
    const otherPending = Option.getOrThrow(
      yield* registry.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;
    expect(otherPending.scope?.key).toBe("remote:other-host");
    yield* registry.respond({ requestId: otherPending.requestId, decision: "deny" });
    expect(yield* Fiber.join(other)).toEqual({ decision: "deny" });

    yield* registry.resetThread(identity.threadId);
    expect(yield* registry.isTokenActive(replacement.token)).toBe(true);
    const reset = yield* registry
      .request(replacement.token, { ...input, scope })
      .pipe(Effect.forkScoped);
    const resetPending = Option.getOrThrow(
      yield* registry.subscribe().pipe(
        Stream.filter((requests) => requests.length === 1),
        Stream.runHead,
      ),
    )[0]!;
    yield* registry.respond({ requestId: resetPending.requestId, decision: "deny" });
    expect(yield* Fiber.join(reset)).toEqual({ decision: "deny" });
  }),
);

it.effect("replaces a thread credential atomically", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const threadId = ThreadId.make("thread-4");
    const first = yield* registry.issue({
      threadId,
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const second = yield* registry.issue({
      threadId,
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    expect(yield* registry.isTokenActive(first.token)).toBe(false);
    yield* registry.revokeProviderSession(first.providerSessionId);
    expect(yield* registry.isTokenActive(second.token)).toBe(true);
  }),
);

it.effect("routes concurrent credentials to their native sessions and revokes only one", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry();
    const firstSession = ProviderSessionId.make("native-one");
    const secondSession = ProviderSessionId.make("native-two");
    const first = yield* registry.issue({
      threadId: ThreadId.make("thread-native-one"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      runtimeSessionId: firstSession,
    });
    const second = yield* registry.issue({
      threadId: ThreadId.make("thread-native-two"),
      providerInstanceId: ProviderInstanceId.make("codex"),
      runtimeSessionId: secondSession,
    });
    const snapshot = yield* Effect.forkScoped(
      registry.subscribePending().pipe(
        Stream.filter((pending) => pending.length === 2),
        Stream.runHead,
      ),
    );
    const firstRequest = yield* Effect.forkScoped(registry.request(first.token, input));
    const secondRequest = yield* Effect.forkScoped(registry.request(second.token, input));
    const pending = Option.getOrThrow(yield* Fiber.join(snapshot));
    expect(pending.map((entry) => entry.runtimeSessionId).sort()).toEqual([
      firstSession,
      secondSession,
    ]);
    expect(pending.find((entry) => entry.runtimeSessionId === firstSession)?.request.threadId).toBe(
      "thread-native-one",
    );
    yield* registry.revokeProviderSession(first.providerSessionId);
    expect(yield* Fiber.join(firstRequest)).toEqual({ decision: "deny" });
    const remaining = Option.getOrThrow(yield* registry.subscribePending().pipe(Stream.runHead));
    expect(remaining).toHaveLength(1);
    expect(remaining[0]?.runtimeSessionId).toBe(secondSession);
    yield* registry.respond({ requestId: remaining[0]!.request.requestId, decision: "allow" });
    expect(yield* Fiber.join(secondRequest)).toEqual({ decision: "allow" });
  }),
);

it.effect("expires pending approvals without retaining a late session allowance", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry({ timeout: "1 second" });
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-5"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const scope = { key: "repo:one", label: "repo one" };
    const pendingSnapshot = yield* Effect.forkScoped(
      registry.subscribe().pipe(Stream.drop(1), Stream.runHead),
    );
    const request = yield* Effect.forkScoped(registry.request(issued.token, { ...input, scope }));
    const pending = Option.getOrThrow(yield* Fiber.join(pendingSnapshot))[0]!;
    yield* TestClock.adjust("1 second");
    expect(yield* Fiber.join(request)).toEqual({ decision: "deny" });
    expect(
      yield* registry.respond({ requestId: pending.requestId, decision: "allow-session" }),
    ).toBe(false);
    const nextSnapshot = yield* Effect.forkScoped(
      registry.subscribe().pipe(Stream.drop(1), Stream.runHead),
    );
    const next = yield* Effect.forkScoped(registry.request(issued.token, { ...input, scope }));
    expect(Option.getOrThrow(yield* Fiber.join(nextSnapshot))).toHaveLength(1);
    yield* registry.revokeAll;
    expect(yield* Fiber.join(next)).toEqual({ decision: "deny" });
  }),
);

it.effect("keeps an approval that wins before its deadline", () =>
  Effect.gen(function* () {
    const registry = yield* makeRegistry({ timeout: "1 second" });
    const issued = yield* registry.issue({
      threadId: ThreadId.make("thread-6"),
      providerInstanceId: ProviderInstanceId.make("codex"),
    });
    const snapshot = yield* Effect.forkScoped(
      registry.subscribe().pipe(Stream.drop(1), Stream.runHead),
    );
    const request = yield* Effect.forkScoped(registry.request(issued.token, input));
    const pending = Option.getOrThrow(yield* Fiber.join(snapshot))[0]!;
    expect(yield* registry.respond({ requestId: pending.requestId, decision: "allow" })).toBe(true);
    yield* TestClock.adjust("1 second");
    expect(yield* Fiber.join(request)).toEqual({ decision: "allow" });
  }),
);

it.effect(
  "publishes pending requests to reconnecting subscribers and clears them on revocation",
  () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry();
      const threadId = ThreadId.make("thread-7");
      const issued = yield* registry.issue({
        threadId,
        providerInstanceId: ProviderInstanceId.make("codex"),
      });
      const update = yield* Effect.forkScoped(
        registry.subscribe().pipe(Stream.drop(1), Stream.runHead),
      );
      const waiting = yield* Effect.forkScoped(registry.request(issued.token, input));
      const pending = Option.getOrThrow(yield* Fiber.join(update));
      expect(pending).toHaveLength(1);
      const reconnectSnapshot = Option.getOrThrow(yield* registry.subscribe().pipe(Stream.runHead));
      expect(reconnectSnapshot).toHaveLength(1);
      yield* registry.revokeThread(threadId);
      expect(yield* Fiber.join(waiting)).toEqual({ decision: "deny" });
      expect(Option.getOrThrow(yield* registry.subscribe().pipe(Stream.runHead))).toEqual([]);
    }),
);

it.effect(
  "limits remembered approvals to one session and scope and clears interrupted requests",
  () =>
    Effect.gen(function* () {
      const registry = yield* makeRegistry();
      const first = yield* registry.issue({
        threadId: ThreadId.make("thread-8"),
        providerInstanceId: ProviderInstanceId.make("codex"),
      });
      const scope = { key: "repo:one", label: "repo one" };
      const initialUpdate = yield* Effect.forkScoped(
        registry.subscribe().pipe(Stream.drop(1), Stream.runHead),
      );
      const initial = yield* Effect.forkScoped(registry.request(first.token, { ...input, scope }));
      const initialPending = Option.getOrThrow(yield* Fiber.join(initialUpdate))[0]!;
      yield* registry.respond({ requestId: initialPending.requestId, decision: "allow-session" });
      expect(yield* Fiber.join(initial)).toEqual({ decision: "allow" });
      expect(
        yield* registry.request(first.token, { ...input, command: "python another.py", scope }),
      ).toEqual({ decision: "allow" });

      const otherScope = { key: "repo:two", label: "repo two" };
      const otherScopeUpdate = yield* Effect.forkScoped(
        registry.subscribe().pipe(Stream.drop(1), Stream.runHead),
      );
      const otherScopeRequest = yield* Effect.forkScoped(
        Effect.interruptible(registry.request(first.token, { ...input, scope: otherScope })),
        { uninterruptible: false },
      );
      const otherScopePending = Option.getOrThrow(yield* Fiber.join(otherScopeUpdate))[0]!;
      expect(otherScopePending.scope?.key).toBe(otherScope.key);
      yield* Fiber.interrupt(otherScopeRequest);
      yield* Effect.yieldNow;
      expect(
        yield* registry.respond({
          requestId: otherScopePending.requestId,
          decision: "allow-session",
        }),
      ).toBe(false);

      const second = yield* registry.issue({
        threadId: ThreadId.make("thread-9"),
        providerInstanceId: ProviderInstanceId.make("codex"),
      });
      const otherSessionUpdate = yield* Effect.forkScoped(
        registry.subscribe().pipe(Stream.drop(1), Stream.runHead),
      );
      const otherSessionRequest = yield* Effect.forkScoped(
        registry.request(second.token, { ...input, scope }),
      );
      expect(Option.getOrThrow(yield* Fiber.join(otherSessionUpdate))).toHaveLength(1);
      yield* registry.revokeAll;
      expect(yield* Fiber.join(otherSessionRequest)).toEqual({ decision: "deny" });
    }),
);
