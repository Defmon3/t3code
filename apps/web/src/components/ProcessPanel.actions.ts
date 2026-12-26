import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  ServerSignalProcessInput,
  ServerSignalProcessResult,
} from "@t3tools/contracts/server";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";

import type { ProcessPanelEntry } from "./ProcessPanel.logic";

type ProcessTerminationOutcome =
  | { readonly type: "cancelled" | "interrupted" | "unavailable" }
  | { readonly type: "completed"; readonly result: ServerSignalProcessResult }
  | { readonly type: "failed"; readonly error: unknown };

export function canKillTestProcess(process: ProcessPanelEntry, canMaintain: boolean): boolean {
  return process.signalable === true && canMaintain;
}

export async function killTestProcess<E>(input: {
  readonly process: ProcessPanelEntry;
  readonly environmentId: EnvironmentId;
  readonly canMaintain: boolean;
  readonly confirm: () => Promise<boolean>;
  readonly signal: (request: {
    readonly environmentId: EnvironmentId;
    readonly input: ServerSignalProcessInput;
  }) => Promise<AtomCommandResult<ServerSignalProcessResult, E>>;
}): Promise<ProcessTerminationOutcome> {
  if (!canKillTestProcess(input.process, input.canMaintain)) return { type: "unavailable" };
  try {
    if (!(await input.confirm())) return { type: "cancelled" };
    const result = await input.signal({
      environmentId: input.environmentId,
      input: {
        pid: input.process.pid,
        startTimeMs: input.process.startTimeMs,
        signal: "SIGKILL",
      },
    });
    if (result._tag === "Success") return { type: "completed", result: result.value };
    return isAtomCommandInterrupted(result)
      ? { type: "interrupted" }
      : { type: "failed", error: squashAtomCommandFailure(result) };
  } catch (error) {
    return { type: "failed", error };
  }
}
