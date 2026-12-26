import type { ExecutionEnvironmentCapabilities } from "@t3tools/contracts/environment";

export function hasGitHistoryCapability(
  capabilities: Pick<ExecutionEnvironmentCapabilities, "gitHistory"> | null | undefined,
): boolean {
  return capabilities?.gitHistory === true;
}
