import { threadIssueKeyOf, type IssueListEntry } from "@t3tools/contracts/issue";

import type { ComposerCommandItem } from "./ComposerCommandMenu";

export function serializeComposerIssueMention(issue: IssueListEntry): string {
  return `[@${issue.displayKey.startsWith("#") ? issue.scope : ""}${issue.displayKey}](${issue.url}) `;
}

export function buildComposerPathMenuItems(input: {
  issues: ReadonlyArray<IssueListEntry>;
  pathItems: ReadonlyArray<Extract<ComposerCommandItem, { type: "path" }>>;
  query: string;
  settledIssueQuery: string;
}): ComposerCommandItem[] {
  if (input.query !== input.settledIssueQuery) return [...input.pathItems];
  return [
    ...input.issues.map((issue) => ({
      id: `issue:${encodeURIComponent(threadIssueKeyOf(issue))}`,
      type: "issue" as const,
      issue,
      label: issue.title,
      description: issue.displayKey,
    })),
    ...input.pathItems,
  ];
}

export function isComposerPathMenuLoading(input: {
  query: string;
  issuesPending: boolean;
  filesPending: boolean;
}): boolean {
  return input.filesPending || (input.query.length > 0 && input.issuesPending);
}
