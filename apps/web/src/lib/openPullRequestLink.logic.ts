import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { parsePullRequestAnchor } from "@t3tools/shared/pullRequestAnchor";

import { PULL_REQUESTS_PANEL_REF } from "../rightPanelStore";

export function pullRequestLinkDestination(
  target: {
    readonly project: { readonly id: ProjectId; readonly environmentId: EnvironmentId };
    readonly repository: string;
    readonly number: number;
    readonly host?: string;
  },
  url: string,
  panelRef: ScopedThreadRef | undefined,
) {
  const { project, repository, number, host } = target;
  const revealUrl = parsePullRequestAnchor(url) === null ? undefined : url;
  const search = {
    repository,
    number,
    ...(host === undefined ? {} : { selectedHost: host }),
    selectedProjectId: project.id,
    selectedEnvironmentId: project.environmentId,
  };
  if (panelRef === undefined) {
    return {
      kind: "list" as const,
      search: {
        involvement: "all" as const,
        state: "all" as const,
        ...search,
        ...(revealUrl === undefined ? {} : { selectedUrl: revealUrl }),
      },
    };
  }
  return {
    kind: "panel" as const,
    ref: panelRef,
    target: {
      ...(panelRef.environmentId === project.environmentId
        ? {}
        : { environmentId: project.environmentId }),
      projectId: project.id,
      ...(host === undefined ? {} : { host }),
      repository,
      url,
      ...(revealUrl === undefined ? {} : { revealUrl }),
      number,
    },
    listSearch: panelRef === PULL_REQUESTS_PANEL_REF ? search : null,
  };
}
