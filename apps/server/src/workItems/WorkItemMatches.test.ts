import { expect, it } from "@effect/vitest";
import { IssueTrackerKind, type IssueListEntry } from "@t3tools/contracts/issue";
import { ProjectId } from "@t3tools/contracts/baseSchemas";
import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { type PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import {
  issueItem,
  pullRequestItem,
  selectWorkItemCandidates,
  resolveWorkItemMatches,
} from "./workItemMatching.ts";

const projectId = ProjectId.make("project");
const createdAt = "2026-01-01T00:00:00Z";
const issue = (key: string, title: string): IssueListEntry => ({
  tracker: IssueTrackerKind.make("linear"),
  host: "linear.app",
  scope: "ENG",
  key,
  url: `https://linear.app/acme/issue/${key}/some-title`,
  displayKey: key,
  projectId,
  projectTitle: "Repository",
  title,
  state: { category: "open", name: "Open" },
  author: null,
  createdAt,
  updatedAt: createdAt,
  closedAt: null,
  assignees: [],
  labels: [],
  commentCount: 0,
});
const source = issue("ENG-11", "Repair login state");
const duplicate = issue("ENG-12", "Repair login cache");
const pullRequest = (number: number, title: string): PullRequestListEntry => ({
  provider: SourceControlProviderKind.make("github"),
  host: "github.com",
  repository: "acme/web",
  url: `https://github.com/acme/web/pull/${number}`,
  number,
  title,
  projectId,
  projectTitle: "Repository",
  state: "open",
  author: null,
  createdAt,
  updatedAt: createdAt,
  headBranch: "topic",
  baseBranch: "main",
  isDraft: false,
  mergeability: "unknown",
  additions: 0,
  deletions: 0,
  viewerReviewRequested: false,
  labels: [],
});
const saved = pullRequest(19, "Repair login state");
const candidate = pullRequest(20, "Repair login cache");

it.each([
  { relationship: "related", displayKey: "#20" },
  { relationship: "duplicate", displayKey: "ENG-12" },
] as const)(
  "suggests $relationship items by their current tracker references",
  ({ relationship, displayKey }) => {
    const candidates = selectWorkItemCandidates(
      issueItem(source),
      "Restore login after session changes.",
      relationship === "related"
        ? [saved, candidate].map(pullRequestItem)
        : [source, duplicate].map(issueItem),
      relationship === "related" ? [saved] : [],
    );

    const result = resolveWorkItemMatches(candidates, {
      matches: [
        { candidate: 1, confidence: "high", reason: "  Same login bug.  " },
        { candidate: 1, confidence: "medium", reason: "Duplicate output" },
        { candidate: 2, confidence: "medium", reason: "Unknown candidate" },
      ],
    });

    expect(result.matches).toHaveLength(1);
    expect(result.matches[0]).toMatchObject({
      displayKey,
      reason: "Same login bug.",
      source:
        relationship === "related"
          ? { kind: "pull-request", reference: { host: "github.com", number: 20 } }
          : {
              kind: "issue",
              reference: { tracker: "linear", host: "linear.app", scope: "ENG", key: "ENG-12" },
            },
    });
  },
);
