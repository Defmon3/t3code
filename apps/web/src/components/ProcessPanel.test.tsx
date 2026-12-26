import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ServerSignalProcessInput } from "@t3tools/contracts/server";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { describe, expect, it } from "vite-plus/test";

import { canKillTestProcess, killTestProcess } from "./ProcessPanel.actions";

const environmentId = EnvironmentId.make("environment-1");
const process = {
  pid: 42,
  startTimeMs: 1_234,
  ppid: 0,
  childPids: [],
  command: "vitest run",
  cwd: "C:\\code\\t3code",
  cpuPercent: 2.4,
  cpuTimeMs: 1_200,
  rssBytes: 16 * 1024 * 1024,
  elapsed: "00:01",
  signalable: true,
};
const signaled = {
  pid: process.pid,
  signal: "SIGKILL",
  signaled: true,
  message: Option.none<string>(),
} as const;

describe("ProcessPanel termination", () => {
  it.each([
    { signalable: true, canMaintain: true, allowed: true },
    { signalable: false, canMaintain: true, allowed: false },
    { signalable: true, canMaintain: false, allowed: false },
  ])(
    "offers termination only for owned processes with permission ($signalable, $canMaintain)",
    (row) => {
      expect(canKillTestProcess({ ...process, signalable: row.signalable }, row.canMaintain)).toBe(
        row.allowed,
      );
    },
  );

  it("confirms before killing the exact detected process", async () => {
    const signals: Array<{ environmentId: EnvironmentId; input: ServerSignalProcessInput }> = [];
    let confirmed = false;

    const result = await killTestProcess({
      process,
      environmentId,
      canMaintain: true,
      confirm: async () => {
        confirmed = true;
        return true;
      },
      signal: async (request) => {
        expect(confirmed).toBe(true);
        signals.push(request);
        return AsyncResult.success(signaled);
      },
    });

    expect(result).toEqual({ type: "completed", result: signaled });
    expect(signals).toEqual([
      { environmentId, input: { pid: 42, startTimeMs: 1_234, signal: "SIGKILL" } },
    ]);
  });

  it("does not signal when termination is not confirmed", async () => {
    const result = await killTestProcess({
      process,
      environmentId,
      canMaintain: true,
      confirm: async () => false,
      signal: async () => {
        throw new Error("An unconfirmed process must not be signaled");
      },
    });

    expect(result).toEqual({ type: "cancelled" });
  });

  it("returns the server message when the process was not signaled", async () => {
    const response = {
      ...signaled,
      signaled: false,
      message: Option.some("Process no longer exists."),
    };
    const result = await killTestProcess({
      process,
      environmentId,
      canMaintain: true,
      confirm: async () => true,
      signal: async () => AsyncResult.success(response),
    });

    expect(result).toEqual({ type: "completed", result: response });
  });

  it.each(["rejection", "failure"] as const)(
    "returns a signal %s without losing its error",
    async (mode) => {
      const error = new Error("Connection lost.");
      const result = await killTestProcess({
        process,
        environmentId,
        canMaintain: true,
        confirm: async () => true,
        signal: async () => {
          if (mode === "rejection") throw error;
          return AsyncResult.failure(Cause.fail(error));
        },
      });

      expect(result).toEqual({ type: "failed", error });
    },
  );
});
