import { HookApprovalHttpRequest } from "@t3tools/contracts/hookApproval";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { HookApprovalRegistry } from "./HookApprovalRegistry.ts";

const MAX_REQUEST_BODY_BYTES = 32_768;

const malformedRequest = HttpServerResponse.jsonUnsafe(
  { error: "invalid_hook_approval_request" },
  { status: 400, headers: { "cache-control": "no-store" } },
);

const unauthorized = HttpServerResponse.jsonUnsafe(
  { error: "invalid_hook_approval_credential" },
  {
    status: 401,
    headers: {
      "cache-control": "no-store",
      "www-authenticate": "Bearer",
    },
  },
);

const bearerToken = (authorization: string | undefined): string | undefined => {
  if (!authorization?.startsWith("Bearer ")) return undefined;
  const token = authorization.slice("Bearer ".length).trim();
  return token.length === 0 ? undefined : token;
};

export const handleHookApprovalRequest = Effect.fn("HookApprovalHttp.handleHookApprovalRequest")(
  function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const token = bearerToken(request.headers.authorization);
    if (!token) return unauthorized;

    const hookApprovals = yield* HookApprovalRegistry;
    if (!(yield* hookApprovals.isTokenActive(token))) return unauthorized;

    const input = yield* HttpServerRequest.schemaBodyJson(HookApprovalHttpRequest).pipe(
      Effect.provideService(HttpServerRequest.MaxBodySize, ByteSize.bytes(MAX_REQUEST_BODY_BYTES)),
      Effect.orElseSucceed(() => undefined),
    );
    if (!input) return malformedRequest;

    const response = yield* hookApprovals.request(token, {
      command: input.command,
      reason: input.reason,
      cwd: input.cwd,
      ...(input.scope ? { scope: input.scope } : {}),
      ...(input.bypass ? { bypass: input.bypass } : {}),
    });
    if (response.decision !== "deny")
      return HttpServerResponse.jsonUnsafe(response, {
        headers: { "cache-control": "no-store" },
      });
    const reason = response.reason ?? input.reason;
    return HttpServerResponse.jsonUnsafe(
      {
        ...response,
        reason,
        feedback: [response.feedback, `Reason: ${reason}`].filter(Boolean).join("\n"),
      },
      { headers: { "cache-control": "no-store" } },
    );
  },
);

export const hookApprovalHttpRouteLayer = Layer.unwrap(
  HookApprovalRegistry.pipe(
    Effect.map((hookApprovals) =>
      HttpRouter.add(
        "POST",
        "/hook-approvals",
        handleHookApprovalRequest().pipe(
          Effect.provideService(HookApprovalRegistry, hookApprovals),
        ),
      ),
    ),
  ),
);
