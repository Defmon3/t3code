import type { OrchestrationProjectShell } from "@t3tools/contracts/orchestrationProject";
import * as Effect from "effect/Effect";

export const collectRegisteredProjectWorktrees = Effect.fn(
  "ProcessDiscoveryCollector.collectRegisteredProjectWorktrees",
)(function* <
  DetectionError extends { readonly message: string },
  WorktreeError extends { readonly message: string },
  DetectionServices,
  WorktreeServices,
>(
  projects: ReadonlyArray<Pick<OrchestrationProjectShell, "id" | "workspaceRoot">>,
  detect: (cwd: string) => Effect.Effect<boolean, DetectionError, DetectionServices>,
  listWorktrees: (
    cwd: string,
  ) => Effect.Effect<ReadonlyArray<string>, WorktreeError, WorktreeServices>,
) {
  const results = yield* Effect.forEach(
    projects,
    (project) =>
      Effect.gen(function* () {
        if (!(yield* detect(project.workspaceRoot))) return [];
        const paths = yield* listWorktrees(project.workspaceRoot);
        return paths.map((path) => ({ projectId: project.id, path }));
      }).pipe(
        Effect.match({
          onSuccess: (worktrees) => ({ worktrees, warnings: [] }),
          onFailure: (error) => ({
            worktrees: [],
            warnings: [
              `Git worktree discovery failed for ${project.workspaceRoot}: ${error.message}`,
            ],
          }),
        }),
      ),
    { concurrency: 4 },
  );
  return {
    worktrees: results.flatMap((result) => result.worktrees),
    warnings: results.flatMap((result) => result.warnings),
  };
});
