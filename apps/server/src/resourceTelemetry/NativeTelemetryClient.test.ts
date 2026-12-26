import {
  type ResourceMonitorDiscoveredProcessSample,
  type ResourceMonitorProcessDiscoveryEvent,
} from "@t3tools/contracts/resourceTelemetry";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";

import {
  appendProcessDiscoveryChunk,
  shareProcessDiscoveryRequest,
  clearProcessDiscoveryRequest,
  type PendingDiscoveryRequest,
  type NativeTelemetryClientError,
} from "./NativeTelemetryClient.ts";

const discoveryProcess = (pid: number): ResourceMonitorDiscoveredProcessSample => ({
  pid,
  ppid: 1,
  startTimeMs: 0,
  runTimeMs: 0,
  name: "vitest",
  command: "vp test",
  status: "Run",
  cpuPercent: 0,
  cpuTimeMs: 0,
  residentBytes: 0,
  virtualBytes: 0,
  ioReadBytes: 0,
  ioWriteBytes: 0,
  ioSemantics: "storage",
});

const discoveryChunk = (
  done: boolean,
  processes: ReadonlyArray<ResourceMonitorDiscoveredProcessSample>,
): ResourceMonitorProcessDiscoveryEvent => ({
  version: 4,
  type: "processDiscovery",
  requestId: "discovery-1",
  done,
  processes,
});

describe("shareProcessDiscoveryRequest", () => {
  it.effect("shares only discovery requests for the same normalized roots", () =>
    Effect.gen(function* () {
      const mutex = yield* Semaphore.make(1);
      const pending = yield* Ref.make<Map<string, PendingDiscoveryRequest>>(new Map());
      let starts = 0;
      const start = (rootKey: string) =>
        Effect.gen(function* () {
          starts += 1;
          const deferred = yield* Deferred.make<
            ReadonlyArray<ResourceMonitorDiscoveredProcessSample>,
            NativeTelemetryClientError
          >();
          const request: PendingDiscoveryRequest = {
            rootKey,
            deferred,
            processes: [],
            completed: Option.none(),
          };
          yield* Ref.update(pending, (current) =>
            new Map(current).set(`discovery-${starts}`, request),
          );
          return request;
        });

      const first = yield* shareProcessDiscoveryRequest({
        mutex,
        pending,
        rootKey: "/workspace-a",
        start: () => start("/workspace-a"),
      });
      const sameRoots = yield* shareProcessDiscoveryRequest({
        mutex,
        pending,
        rootKey: "/workspace-a",
        start: () => start("/workspace-a"),
      });
      const differentRoots = yield* shareProcessDiscoveryRequest({
        mutex,
        pending,
        rootKey: "/workspace-b",
        start: () => start("/workspace-b"),
      });

      expect(first).toEqual(sameRoots);
      expect(differentRoots.type).toBe("pending");
      expect(starts).toBe(2);
    }),
  );

  it.effect("clears active successes and returns a late discovery result once", () =>
    Effect.gen(function* () {
      const mutex = yield* Semaphore.make(1);
      const pending = yield* Ref.make<Map<string, PendingDiscoveryRequest>>(new Map());
      let starts = 0;
      const start = () =>
        Effect.gen(function* () {
          starts += 1;
          const deferred = yield* Deferred.make<
            ReadonlyArray<ResourceMonitorDiscoveredProcessSample>,
            NativeTelemetryClientError
          >();
          const request: PendingDiscoveryRequest = {
            rootKey: "/workspace-a",
            deferred,
            processes: [],
            completed: Option.none(),
          };
          yield* Ref.set(pending, new Map([[`discovery-${starts}`, request]]));
          return request;
        });

      const first = yield* shareProcessDiscoveryRequest({
        mutex,
        pending,
        rootKey: "/workspace-a",
        start,
      });
      expect(first.type).toBe("pending");
      if (first.type !== "pending") return;
      yield* Ref.set(
        pending,
        new Map([
          [
            "discovery-1",
            {
              ...first.request,
              completed: Option.some([discoveryProcess(4_242)]),
            },
          ],
        ]),
      );

      yield* clearProcessDiscoveryRequest(pending, first.request.deferred);
      const fresh = yield* shareProcessDiscoveryRequest({
        mutex,
        pending,
        rootKey: "/workspace-a",
        start,
      });
      expect(fresh.type).toBe("pending");
      if (fresh.type !== "pending") return;
      expect(starts).toBe(2);

      yield* Ref.set(
        pending,
        new Map([
          [
            "discovery-2",
            {
              ...fresh.request,
              completed: Option.some([discoveryProcess(4_242)]),
            },
          ],
        ]),
      );

      const lateResult = yield* shareProcessDiscoveryRequest({
        mutex,
        pending,
        rootKey: "/workspace-a",
        start,
      });
      expect(lateResult).toEqual({ type: "completed", processes: [discoveryProcess(4_242)] });
      expect(starts).toBe(2);

      const recovered = yield* shareProcessDiscoveryRequest({
        mutex,
        pending,
        rootKey: "/workspace-a",
        start,
      });
      expect(recovered.type).toBe("pending");
      expect(starts).toBe(3);
    }),
  );
});

describe("appendProcessDiscoveryChunk", () => {
  it("retains all bounded chunks until the completion event", () => {
    const first = appendProcessDiscoveryChunk([], discoveryChunk(false, [discoveryProcess(1)]));
    const completed = appendProcessDiscoveryChunk(
      first,
      discoveryChunk(true, [discoveryProcess(513)]),
    );

    expect(completed.map((process) => process.pid)).toEqual([1, 513]);
  });

  it("keeps an empty completion event as a successful empty discovery", () => {
    expect(appendProcessDiscoveryChunk([], discoveryChunk(true, []))).toEqual([]);
  });
});
