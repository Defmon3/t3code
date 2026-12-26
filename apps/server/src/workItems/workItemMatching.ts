import {
  normalizeWorkItemLinkKey,
  type WorkItemMatchResult,
  type WorkItemTaskSourceRef,
} from "@t3tools/contracts/workItem";
import { type IssueListEntry } from "@t3tools/contracts/issue";
import { type PullRequestDetail, type PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import type { WorkItemMatchGenerationResult } from "@t3tools/provider-core/server/textGeneration";

export const issueItem = (entry: IssueListEntry) => ({
  source: {
    kind: "issue",
    reference: {
      projectId: entry.projectId,
      tracker: entry.tracker,
      host: entry.host,
      scope: entry.scope,
      key: entry.key,
    },
  } satisfies WorkItemTaskSourceRef,
  provider: entry.tracker,
  repository: entry.scope,
  displayKey: entry.displayKey,
  title: entry.title,
  url: entry.url,
});

export const pullRequestItem = (entry: PullRequestListEntry | PullRequestDetail) => ({
  source: {
    kind: "pull-request",
    reference: {
      projectId: entry.projectId,
      host: new URL(entry.url).host,
      repository: entry.repository,
      number: entry.number,
    },
  } satisfies WorkItemTaskSourceRef,
  provider: entry.provider,
  repository: entry.repository,
  displayKey: `#${entry.number}`,
  title: entry.title,
  url: entry.url,
});

const words = (text: string) =>
  new Set(text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}-]{2,}/gu) ?? []);

type Candidate = ReturnType<typeof issueItem> | ReturnType<typeof pullRequestItem>;

export function selectWorkItemCandidates(
  item: Candidate,
  body: string,
  entries: readonly Candidate[],
  excluded: ReadonlyArray<{ readonly provider: string; readonly url: string }>,
) {
  const seen = new Set(
    [item, ...excluded].map(({ provider, url }) => normalizeWorkItemLinkKey({ provider, url }).url),
  );
  const sourceWords = words(`${item.title} ${body}`);
  return entries
    .slice(0, 50)
    .flatMap((candidate) => {
      const url = normalizeWorkItemLinkKey(candidate).url;
      if (seen.has(url)) return [];
      seen.add(url);
      return [
        {
          candidate,
          score: [...words(candidate.title)].filter((word) => sourceWords.has(word)).length,
        },
      ];
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(({ candidate }) => candidate);
}

export function resolveWorkItemMatches(
  candidates: readonly Candidate[],
  generated: WorkItemMatchGenerationResult,
): WorkItemMatchResult {
  const returned = new Set<number>();
  return {
    matches: generated.matches
      .flatMap(({ candidate, confidence, reason }) => {
        const match = candidates[candidate - 1];
        const explanation = reason.trim().slice(0, 300);
        if (match === undefined || returned.has(candidate) || explanation === "") return [];
        returned.add(candidate);
        const { source, provider, displayKey, title, url } = match;
        return [{ source, provider, displayKey, title, url, confidence, reason: explanation }];
      })
      .slice(0, 5),
  };
}
