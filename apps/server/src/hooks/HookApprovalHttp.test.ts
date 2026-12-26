import { expect, it } from "@effect/vitest";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  HookApprovalRespondInput,
  type HookApprovalBypass,
  type HookApprovalHttpResponse,
} from "@t3tools/contracts/hookApproval";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  HookApprovalRequestInput,
  HookApprovalRegistryShape,
} from "./HookApprovalRegistry.ts";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as HttpBody from "effect/http/HttpBody";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

import { handleHookApprovalRequest, hookApprovalHttpRouteLayer } from "./HookApprovalHttp.ts";
import { HookApprovalRegistry } from "./HookApprovalRegistry.ts";
import * as HookApprovalRegistryModule from "./HookApprovalRegistry.ts";

const decodeHookApprovalResponse = Schema.decodeUnknownSync(HookApprovalRespondInput);
const bypass = {
  rule: "remote-command",
  technique: "encoded-command",
  tier: 2,
  steps: [
    { command: "git status", triggered: false },
    { command: "ssh remote.example hostname", triggered: true },
  ],
  reasoning: "A local wrapper executes a remote command.",
  runtime: "",
  model: "",
  sessionId: "",
  threadTitle: "",
  threadId: "untrusted-routing-thread",
} satisfies HookApprovalBypass;

const request = (body: unknown, authorization?: string) =>
  HttpServerRequest.fromWeb(
    new Request("http://127.0.0.1:3773/hook-approvals", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(authorization ? { authorization } : {}),
      },
      body: JSON.stringify(body),
    }),
  );

const responseJson = (response: HttpServerResponse.HttpServerResponse) => {
  if (response.body._tag !== "Uint8Array") throw new Error("Expected a JSON response body");
  return JSON.parse(new TextDecoder().decode(response.body.body)) as unknown;
};

const run = (httpRequest: ReturnType<typeof request>, hookApprovals: HookApprovalRegistryShape) =>
  handleHookApprovalRequest().pipe(
    Effect.provideService(HttpServerRequest.HttpServerRequest, httpRequest),
    Effect.provideService(HookApprovalRegistry, hookApprovals),
  );

const hookApprovals = (
  overrides: Partial<HookApprovalRegistryShape> = {},
): HookApprovalRegistryShape => ({
  resetThread: () => Effect.void,
  bindConversation: () => Effect.void,
  suspendProviderSession: () => Effect.void,
  revokeRuntimeSession: () => Effect.void,
  revokeProviderInstance: () => Effect.void,
  issue: () => Effect.die("unused"),
  isTokenActive: () => Effect.succeed(true),
  request: () => Effect.succeed({ decision: "deny" }),
  respond: () => Effect.succeed(false),
  subscribe: () => Stream.empty,
  subscribeGrants: () => Stream.empty,
  revokeGrant: () => Effect.void,
  getPending: () => Effect.die("unused"),
  revokeThread: () => Effect.void,
  revokeProviderSession: () => Effect.void,
  subscribePending: () => Stream.empty,
  revokeAll: Effect.void,
  ...overrides,
});

it.effect("rejects missing and unknown hook credentials", () =>
  Effect.gen(function* () {
    const missing = yield* run(request({}), hookApprovals());
    const unknown = yield* run(
      request({ command: "git status", reason: "Check state", cwd: "C:/repo" }, "Bearer unknown"),
      hookApprovals({ isTokenActive: () => Effect.succeed(false) }),
    );

    expect(missing.status).toBe(401);
    expect(unknown.status).toBe(401);
  }),
);

it.effect("rejects malformed hook approval payloads", () =>
  Effect.gen(function* () {
    const response = yield* run(
      request({ command: "git status", reason: "", cwd: "C:/repo" }, "Bearer valid"),
      hookApprovals(),
    );

    expect(response.status).toBe(400);
  }),
);

it.effect.each(
  [
    { ...bypass, rule: "" },
    { ...bypass, technique: "" },
    { ...bypass, tier: 0 },
    { ...bypass, tier: 1.5 },
    { ...bypass, tier: 3 },
    { ...bypass, steps: [] },
    { ...bypass, steps: [{ command: "", triggered: true }] },
    { ...bypass, steps: [{ command: "git status", triggered: "true" }] },
    { ...bypass, runtime: undefined },
    null,
  ].map((metadata) => ({ metadata })),
)("rejects malformed bypass metadata %j", ({ metadata: invalidBypass }) =>
  Effect.gen(function* () {
    const response = yield* run(
      request(
        { command: "git status", reason: "Check state", cwd: "C:/repo", bypass: invalidBypass },
        "Bearer valid",
      ),
      hookApprovals(),
    );

    expect(response.status).toBe(400);
  }),
);

it.effect.each([1, 2] as const)(
  "preserves tier %s bypass metadata and routes only through the authenticated credential",
  (tier) =>
    Effect.gen(function* () {
      const registry = yield* HookApprovalRegistryModule.__testing
        .make()
        .pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
      const threadId = ThreadId.make("hook-bypass-authenticated-thread");
      const credential = yield* registry.issue({
        threadId,
        providerInstanceId: ProviderInstanceId.make("codex"),
      });
      const metadata = { ...bypass, tier };
      const body = {
        command: "ssh remote.example hostname",
        reason: "Run remote command",
        cwd: "C:/repo",
        scope: { key: "remote:example", label: "Remote example" },
        threadId: bypass.threadId,
        bypass: metadata,
      };
      const unauthorized = yield* run(request(body, "Bearer unknown"), registry);
      expect(unauthorized.status).toBe(401);
      const waiting = yield* run(request(body, `Bearer ${credential.token}`), registry).pipe(
        Effect.forkScoped,
      );
      const pending = Option.getOrThrow(
        yield* registry.subscribe().pipe(
          Stream.filter((requests) => requests.length === 1),
          Stream.runHead,
        ),
      )[0]!;

      expect(pending).toMatchObject({
        threadId,
        command: body.command,
        reason: body.reason,
        cwd: body.cwd,
        scope: body.scope,
        bypass: metadata,
      });
      expect(yield* registry.respond({ requestId: pending.requestId, decision: "deny" })).toBe(
        true,
      );
      const response = yield* Fiber.join(waiting);
      expect(response.status).toBe(200);
      expect(responseJson(response)).toEqual({
        decision: "deny",
        reason: body.reason,
        feedback: `Reason: ${body.reason}`,
      });
    }).pipe(Effect.provide(NodeHttpServer.layerTest)),
);

it.effect.each([undefined, { key: "remote:notrory", label: "Remote access to notrory" }])(
  "remembers session approval across hook commands for scope %j",
  (scope) =>
    Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* HookApprovalRegistryModule.__testing
          .make()
          .pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
        yield* HttpRouter.serve(
          hookApprovalHttpRouteLayer.pipe(
            Layer.provide(Layer.succeed(HookApprovalRegistry, registry)),
          ),
          { disableListenLog: true, disableLogger: true },
        ).pipe(Layer.build);
        const credential = yield* registry.issue({
          threadId: ThreadId.make("hook-http-thread"),
          providerInstanceId: ProviderInstanceId.make("codex"),
        });
        const client = yield* HttpClient.HttpClient;
        const response = yield* client
          .post("/hook-approvals", {
            headers: { authorization: `Bearer ${credential.token}` },
            body: HttpBody.jsonUnsafe({
              command: "git status",
              reason: "Check state",
              cwd: "C:/repo",
              ...(scope ? { scope } : {}),
            }),
          })
          .pipe(Effect.forkScoped({ startImmediately: true }));
        const requests = Option.getOrThrow(
          yield* registry.subscribe().pipe(
            Stream.filter((pending) => pending.length > 0),
            Stream.runHead,
          ),
        );
        const approval = requests[0]!;
        expect(approval.scope).toEqual(scope);
        yield* registry.respond({
          requestId: approval.requestId,
          decision: "allow-session",
          duration: "15-minutes",
        });
        const completed = yield* Fiber.join(response);

        expect(completed.status).toBe(200);
        expect(yield* completed.json).toEqual({ decision: "allow" });
        const repeated = yield* client.post("/hook-approvals", {
          headers: { authorization: `Bearer ${credential.token}` },
          body: HttpBody.jsonUnsafe({
            command: "git diff",
            reason: "Inspect changes",
            cwd: "C:/other-repo",
            ...(scope ? { scope } : {}),
          }),
        });
        expect(repeated.status).toBe(200);
        expect(yield* repeated.json).toEqual({ decision: "allow" });
        expect(Option.getOrThrow(yield* registry.subscribe().pipe(Stream.runHead))).toEqual([]);
        yield* registry.revokeProviderSession(credential.providerSessionId);
        const revoked = yield* client.post("/hook-approvals", {
          headers: { authorization: `Bearer ${credential.token}` },
          body: HttpBody.jsonUnsafe({
            command: "git diff",
            reason: "Inspect changes",
            cwd: "C:/repo",
          }),
        });
        expect(revoked.status).toBe(401);
      }).pipe(Effect.provide(NodeHttpServer.layerTest)),
    ),
);

it.effect.each(["deny", "allow", "allow-session"] as const)(
  "returns denial reason and user feedback only when the hook decision is denied (%s)",
  (decision) =>
    Effect.scoped(
      Effect.gen(function* () {
        const registry = yield* HookApprovalRegistryModule.__testing
          .make()
          .pipe(Effect.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)));
        const credential = yield* registry.issue({
          threadId: ThreadId.make("hook-feedback-thread"),
          providerInstanceId: ProviderInstanceId.make("codex"),
        });
        const pending = yield* Effect.forkScoped(
          run(
            request(
              { command: "git status", reason: "Check state", cwd: "C:/repo" },
              `Bearer ${credential.token}`,
            ),
            registry,
          ),
        );
        const requests = Option.getOrThrow(
          yield* registry.subscribe().pipe(
            Stream.filter((entries) => entries.length === 1),
            Stream.runHead,
          ),
        );
        yield* registry.respond(
          decodeHookApprovalResponse({
            requestId: requests[0]!.requestId,
            decision,
            feedback: "Keep this work on the local machine.",
          }),
        );

        const response = yield* Fiber.join(pending);
        expect(response.status).toBe(200);
        expect(responseJson(response)).toEqual({
          decision: decision === "allow-session" ? "allow" : decision,
          ...(decision === "deny" ? { reason: "Check state" } : {}),
          ...(decision === "deny"
            ? { feedback: "Keep this work on the local machine.\nReason: Check state" }
            : {}),
        });
      }).pipe(Effect.provide(NodeHttpServer.layerTest)),
    ),
);

it.effect("waits for a hook decision and returns it", () =>
  Effect.gen(function* () {
    const decision = yield* Deferred.make<HookApprovalHttpResponse>();
    const received = yield* Deferred.make<HookApprovalRequestInput>();
    const pending = yield* Effect.forkChild(
      run(
        request(
          {
            command: "  git status\n",
            reason: "Inspect the working tree",
            cwd: "C:/repo",
            scope: { key: "git-status", label: "Git status" },
          },
          "Bearer valid",
        ),
        hookApprovals({
          request: (_token, input) =>
            Deferred.succeed(received, input).pipe(Effect.andThen(Deferred.await(decision))),
        }),
      ),
    );

    expect(yield* Deferred.await(received)).toEqual({
      command: "  git status\n",
      reason: "Inspect the working tree",
      cwd: "C:/repo",
      scope: { key: "git-status", label: "Git status" },
    });
    yield* Deferred.succeed(decision, { decision: "allow-session" });
    const response = yield* Fiber.join(pending);

    expect(response.status).toBe(200);
    expect(responseJson(response)).toEqual({ decision: "allow-session" });
  }),
);
