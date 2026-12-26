import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it } from "vite-plus/test";

import { ISSUES_PANEL_REF, PULL_REQUESTS_PANEL_REF } from "../rightPanelStore";
import { pullRequestLinkDestination } from "./openPullRequestLink.logic";

const environmentId = EnvironmentId.make("local");
const target = {
  project: { id: ProjectId.make("project"), environmentId },
  repository: "acme/app",
  host: "github.com",
  number: 7,
};
const url = "https://github.com/acme/app/pull/7";

it.each([
  { surface: "issues", panelRef: ISSUES_PANEL_REF, updatesList: false },
  { surface: "pull-requests", panelRef: PULL_REQUESTS_PANEL_REF, updatesList: true },
  {
    surface: "thread",
    panelRef: scopeThreadRef(environmentId, ThreadId.make("thread")),
    updatesList: false,
  },
])("opens links in the owning $surface panel", ({ panelRef, updatesList }) => {
  const destination = pullRequestLinkDestination(target, url, panelRef);
  expect(destination).toMatchObject({
    kind: "panel",
    ref: panelRef,
    target: { projectId: "project", repository: "acme/app", number: 7, url },
  });
  if (destination.kind !== "panel") throw new Error("Expected a panel destination");
  expect(destination.listSearch !== null).toBe(updatesList);
  expect(destination.target).toEqual({
    ...(panelRef.environmentId === environmentId ? {} : { environmentId }),
    projectId: target.project.id,
    host: target.host,
    repository: target.repository,
    number: target.number,
    url,
  });
});
