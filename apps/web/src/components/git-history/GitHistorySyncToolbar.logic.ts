import type { VcsHistoryRef } from "@t3tools/contracts/git";
import { mSource, msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";

export type GitHistorySyncAction = "fetch" | "pull" | "push";

export interface GitHistorySyncActionState {
  readonly action: GitHistorySyncAction;
  readonly disabled: boolean;
  readonly tooltip: string;
  readonly count: number;
}

export function resolveGitHistorySyncActions(
  selectedRef: VcsHistoryRef | null,
  resolve: MessageResolver = mSource,
): ReadonlyArray<GitHistorySyncActionState> {
  if (selectedRef === null) {
    return (["fetch", "pull", "push"] as const).map((action) => ({
      action,
      disabled: true,
      tooltip: resolve(msg("Select a branch to sync.")),
      count: 0,
    }));
  }

  const isLocalBranch = !selectedRef.isRemote && !selectedRef.isTag;
  const hasUpstream = selectedRef.upstreamName !== undefined;
  const aheadCount = selectedRef.aheadCount ?? 0;
  const behindCount = selectedRef.behindCount ?? 0;
  const unavailable = (
    action: GitHistorySyncAction,
    tooltip: string,
  ): GitHistorySyncActionState => ({
    action,
    disabled: true,
    tooltip: resolve(tooltip),
    count: 0,
  });

  const fetch = selectedRef.isTag
    ? unavailable("fetch", msg("Select a branch or remote ref to fetch."))
    : isLocalBranch && !hasUpstream
      ? unavailable("fetch", msg("The selected branch has no upstream remote."))
      : {
          action: "fetch" as const,
          disabled: false,
          tooltip: resolve(msg("Fetch selected remote.")),
          count: 0,
        };
  if (!isLocalBranch) {
    return [
      fetch,
      unavailable("pull", msg("Pull is available only for local branches with an upstream.")),
      unavailable("push", msg("Push is available only for local branches with an upstream.")),
    ];
  }
  if (!hasUpstream) {
    return [
      fetch,
      unavailable("pull", msg("The selected branch has no upstream configured.")),
      unavailable("push", msg("Publish is not available for branches without an upstream.")),
    ];
  }
  return [
    fetch,
    behindCount > 0
      ? {
          action: "pull",
          disabled: false,
          tooltip: resolve(msg("Fast-forward selected branch.")),
          count: behindCount,
        }
      : unavailable("pull", msg("The selected branch is up to date.")),
    aheadCount > 0
      ? {
          action: "push",
          disabled: false,
          tooltip: resolve(msg("Push selected branch.")),
          count: aheadCount,
        }
      : unavailable("push", msg("No commits to push.")),
  ];
}

export function selectedHistoryRef(
  selectedRevision: { readonly revision: string } | null | undefined,
  refs: ReadonlyArray<VcsHistoryRef>,
): VcsHistoryRef | null {
  if (selectedRevision === null || selectedRevision === undefined) return null;
  const prefix = selectedRevision.revision.startsWith("refs/heads/")
    ? "refs/heads/"
    : selectedRevision.revision.startsWith("refs/remotes/")
      ? "refs/remotes/"
      : "refs/tags/";
  return refs.find((ref) => `${prefix}${ref.name}` === selectedRevision.revision) ?? null;
}

export function isGitHistorySolveOffer(error: string): boolean {
  return /diverg|not possible to fast-forward|non-fast-forward|fetch first/i.test(error);
}

export function gitHistorySolvePrompt(input: {
  readonly cwd: string;
  readonly action: "pull" | "push";
  readonly refName: string;
  readonly upstreamName: string;
  readonly error: string;
}): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- This prompt is sent to the agent in English.
  return `Resolve the Git ${input.action} failure.\n\ncwd: ${input.cwd}\nbranch: ${input.refName}\nupstream: ${input.upstreamName}\naction: ${input.action}\nerror: ${input.error.replace(/[\r\n]+/g, " ").trim()}`;
}
