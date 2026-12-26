import { IssueTrackerKind, type IssueListEntry } from "@t3tools/contracts/issue";
import { describe, expect, it } from "vite-plus/test";

import {
  buildComposerPathMenuItems,
  isComposerPathMenuLoading,
  serializeComposerIssueMention,
} from "./ComposerCommandMenu.logic";

const issue = {
  tracker: IssueTrackerKind.make("github"),
  host: "github.com",
  projectId: "project-1" as IssueListEntry["projectId"],
  projectTitle: "Acme",
  scope: "acme/app",
  key: "12",
  displayKey: "#12",
  title: "Fix session refresh",
  url: "https://github.com/acme/app/issues/12",
  author: null,
  state: { category: "open", name: "Open" },
  createdAt: "2026-08-20T10:00:00Z",
  updatedAt: "2026-08-20T11:00:00Z",
  closedAt: null,
  assignees: [],
  labels: [],
  commentCount: 0,
} satisfies IssueListEntry;

describe("composer issue suggestions", () => {
  it.each([
    [issue, "acme/app#12"],
    [
      {
        ...issue,
        tracker: IssueTrackerKind.make("linear"),
        scope: "ENG",
        key: "ENG-12",
        displayKey: "ENG-12",
        url: "https://linear.app/acme/issue/ENG-12",
      },
      "ENG-12",
    ],
  ] as const)("serializes the issue reference and exact URL", (entry, reference) => {
    expect(serializeComposerIssueMention(entry)).toBe(`[@${reference}](${entry.url}) `);
  });

  it("waits on files immediately and on issues once the path query has text", () => {
    expect(isComposerPathMenuLoading({ query: "", issuesPending: true, filesPending: true })).toBe(
      true,
    );
    expect(isComposerPathMenuLoading({ query: "", issuesPending: true, filesPending: false })).toBe(
      false,
    );
    expect(
      isComposerPathMenuLoading({ query: "src", issuesPending: true, filesPending: false }),
    ).toBe(true);
    expect(
      isComposerPathMenuLoading({ query: "src", issuesPending: false, filesPending: true }),
    ).toBe(true);
  });

  it("keeps file results first while a new issue query is settling", () => {
    const pathItem = {
      id: "path:file:src/app.ts",
      type: "path" as const,
      path: "src/app.ts",
      pathKind: "file" as const,
      searchTarget: { environmentId: null, cwd: "/work", query: "src" },
      label: "app.ts",
      description: "src",
    };

    expect(
      buildComposerPathMenuItems({
        issues: [issue],
        pathItems: [pathItem],
        query: "src",
        settledIssueQuery: "",
      }),
    ).toEqual([pathItem]);
  });

  it("keeps issue hosts in result identity when the query is settled", () => {
    const items = buildComposerPathMenuItems({
      issues: [issue, { ...issue, host: "github.acme.test" }],
      pathItems: [],
      query: "session",
      settledIssueQuery: "session",
    });

    expect(items.map((item) => item.id)).toEqual([
      "issue:github%00github.com%00acme%2Fapp%0012",
      "issue:github%00github.acme.test%00acme%2Fapp%0012",
    ]);
  });
});
