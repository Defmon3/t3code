import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useAtomValue } from "@effect/atom-react";
import { T } from "gt-react";

import { useEnvironment } from "~/state/environments";
import { useProjects } from "~/state/entities";
import { environmentThreadShells } from "~/state/threads";
import { ProcessPanel } from "./ProcessPanel";

export function ProcessPanelForEnvironment({
  environmentId,
  active = true,
}: {
  readonly environmentId: EnvironmentId;
  readonly active?: boolean;
}) {
  return active ? <ActiveProcessPanel environmentId={environmentId} /> : null;
}

function ActiveProcessPanel({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const environment = useEnvironment(environmentId);
  const allProjects = useProjects();
  const allThreads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const projects = allProjects.filter((project) => project.environmentId === environmentId);
  const threads = allThreads.filter((thread) => thread.environmentId === environmentId);
  if (!environment) {
    return (
      <p role="alert">
        <T>The process environment is unavailable.</T>
      </p>
    );
  }
  return (
    <ProcessPanel
      environmentId={environmentId}
      environmentConnectionPhase={environment.connection.phase}
      projects={projects}
      threads={threads}
    />
  );
}
