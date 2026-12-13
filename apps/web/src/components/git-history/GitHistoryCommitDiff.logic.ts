import { getRenderablePatch } from "../../lib/diffRendering";

export function resolveGitHistoryCommitDiff(hash: string, diff: string | null, filePath?: string) {
  const renderable = getRenderablePatch(
    diff ?? undefined,
    `git-history:${hash}:${filePath ?? "all"}`,
  );
  return renderable?.kind === "files"
    ? { ...renderable, layout: filePath ? ("single" as const) : ("virtualized" as const) }
    : renderable;
}
