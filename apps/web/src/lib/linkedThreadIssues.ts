import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ThreadIssueLink } from "@t3tools/contracts/issue";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveIssueLinkTarget } from "@t3tools/client-runtime/issue-links";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";

export function linkedIssuePanelTarget(
  environmentId: EnvironmentId,
  link: ThreadIssueLink,
  projects: ReadonlyArray<Pick<EnvironmentProject, "id" | "environmentId" | "repositoryIdentity">>,
  issuesAvailable: boolean,
) {
  if (!issuesAvailable) return null;
  const project = projects.find(
    (project) => project.environmentId === environmentId && project.id === link.projectId,
  );
  if (project === undefined) return null;
  if (sourceControlClients.find(link.tracker) !== undefined) {
    const resolved = resolveIssueLinkTarget({ url: link.url, projects: [project] });
    if (
      resolved === null ||
      resolved.ref.tracker !== link.tracker ||
      resolved.ref.host?.toLowerCase() !== link.host.toLowerCase() ||
      resolved.ref.scope.toLowerCase() !== link.scope.toLowerCase() ||
      resolved.ref.key !== link.key
    )
      return null;
  }
  return {
    projectId: link.projectId,
    tracker: link.tracker,
    host: link.host,
    scope: link.scope,
    key: link.key,
    url: link.url,
  };
}

export function threadIssueUnlinkInput(threadRef: ScopedThreadRef, link: ThreadIssueLink) {
  return {
    environmentId: threadRef.environmentId,
    input: {
      threadId: threadRef.threadId,
      tracker: link.tracker,
      host: link.host,
      scope: link.scope,
      key: link.key,
    },
  };
}
