import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { ThreadIssueLink } from "@t3tools/contracts/issue";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import * as Schema from "effect/Schema";
import { expect, it } from "vite-plus/test";

import { linkedIssuePanelTarget, threadIssueUnlinkInput } from "../../lib/linkedThreadIssues";
import { pullRequestQuickActions } from "./pullRequestList.logic";

const environmentId = EnvironmentId.make("remote");
const ref = scopeThreadRef(environmentId, ThreadId.make("thread-1"));
const issue = Schema.decodeSync(ThreadIssueLink)({
  tracker: "github",
  host: "github.com",
  scope: "acme/app",
  key: "12",
  projectId: "project-1",
  url: "https://github.com/acme/app/issues/12",
  source: "manual",
  linkedAt: "2026-10-07T00:00:00Z",
  displayKey: "#12",
  title: "Fix refresh",
});
const projects = [
  {
    id: ProjectId.make("project-1"),
    environmentId,
    repositoryIdentity: {
      provider: SourceControlProviderKind.make("github"),
      canonicalKey: "github.com/acme/app",
      displayName: "acme/app",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/app.git",
      },
    },
  },
  {
    id: ProjectId.make("project-2"),
    environmentId,
    repositoryIdentity: {
      provider: SourceControlProviderKind.make("github"),
      canonicalKey: "github.com/acme/api",
      displayName: "acme/api",
      locator: {
        source: "git-remote" as const,
        remoteName: "origin",
        remoteUrl: "https://github.com/acme/api.git",
      },
    },
  },
];

it.each([
  { name: "opens the saved GitHub project", link: issue, projectId: "project-1" },
  {
    name: "opens another repository in its saved source project",
    link: {
      ...issue,
      projectId: ProjectId.make("project-2"),
      scope: "acme/api",
      key: "3",
      url: "https://github.com/acme/api/issues/3",
    },
    projectId: "project-2",
  },
  {
    name: "keeps a standalone tracker's saved source project",
    link: Schema.decodeSync(ThreadIssueLink)({
      ...issue,
      projectId: "project-2",
      tracker: "linear",
      host: "linear.app",
      scope: "ENG",
      key: "ENG-12",
      url: "https://linear.app/acme/issue/ENG-12",
    }),
    projectId: "project-2",
  },
])("$name", ({ link, projectId }) => {
  expect(linkedIssuePanelTarget(environmentId, link, projects, true)).toEqual({
    projectId,
    tracker: link.tracker,
    host: link.host,
    scope: link.scope,
    key: link.key,
    url: link.url,
  });
});

it.each([
  {
    name: "missing source project",
    link: { ...issue, projectId: ProjectId.make("missing") },
    available: true,
  },
  {
    name: "host no local project uses",
    link: {
      ...issue,
      host: "github.acme.test",
      url: "https://github.acme.test/acme/app/issues/12",
    },
    available: true,
  },
  {
    name: "different issue URL",
    link: { ...issue, url: "https://github.com/acme/app/issues/99" },
    available: true,
  },
  { name: "server without issue support", link: issue, available: false },
])("leaves a $name link to the browser", ({ link, available }) => {
  expect(linkedIssuePanelTarget(environmentId, link, projects, available)).toBeNull();
});

it("does not borrow a saved project from another environment", () => {
  expect(linkedIssuePanelTarget(EnvironmentId.make("elsewhere"), issue, projects, true)).toBeNull();
});

it.each(["github.com", "github.acme.test"])("unlinks only the issue on %s", (host) => {
  expect(threadIssueUnlinkInput(ref, { ...issue, host })).toEqual({
    environmentId,
    input: { threadId: ref.threadId, tracker: "github", host, scope: "acme/app", key: "12" },
  });
});

it.each([
  ["open", false, ["close", "merge"]],
  ["open", true, ["close", "ready"]],
  ["closed", false, ["reopen"]],
  ["merged", false, []],
] as const)(
  "keeps fast PR actions beside issue links (%s, draft %s)",
  (state, isDraft, actions) => {
    const hostActions = sourceControlClients.get(
      SourceControlProviderKind.make("github"),
    ).changeRequestActions;
    expect(pullRequestQuickActions({ state, isDraft }, hostActions)).toEqual(actions);
    expect(linkedIssuePanelTarget(environmentId, issue, projects, true)).not.toBeNull();
  },
);
