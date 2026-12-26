import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { VcsHistoryRef, VcsListHistoryRefsResult } from "@t3tools/contracts/git";
import type { GitHistoryRevisionState } from "./GitHistoryPanelState";

export function gitHistoryFavoriteStorageKey(
  environmentId: EnvironmentId,
  repositoryKey: string,
): string {
  return `t3code:git-history-favorites:v1:${environmentId}:${repositoryKey}`;
}

export function toggleGitHistoryFavorite(
  favorites: ReadonlyArray<string>,
  branch: string,
): ReadonlyArray<string> {
  return favorites.includes(branch)
    ? favorites.filter((value) => value !== branch)
    : [...favorites, branch];
}

export function favoriteGitHistoryRefs(
  localRefs: ReadonlyArray<VcsHistoryRef>,
  favorites: ReadonlySet<string>,
  normalizedRefFilter: string,
): ReadonlyArray<VcsHistoryRef> {
  return localRefs.filter(
    (ref) =>
      favorites.has(ref.name) &&
      (normalizedRefFilter.length === 0 ||
        ref.name.toLocaleLowerCase().includes(normalizedRefFilter)),
  );
}

export function shouldLoadGitHistoryRefs(
  namespace: "remote" | "tags",
  filter: string,
  expandedKeys: ReadonlySet<string>,
  selectedRevision: GitHistoryRevisionState | null | undefined,
): boolean {
  return (
    filter.length > 0 ||
    expandedKeys.has(`section:${namespace}`) ||
    selectedRevision?.revision.startsWith(
      namespace === "remote" ? "refs/remotes/" : "refs/tags/",
    ) === true
  );
}

export function scopedGitHistoryRevision(
  scopeKey: string,
  selectedState: {
    readonly scopeKey: string;
    readonly selectedRevision: GitHistoryRevisionState | null | undefined;
  },
  controlledState?: { readonly selectedRevision: GitHistoryRevisionState | null | undefined },
): GitHistoryRevisionState | null | undefined {
  return controlledState !== undefined
    ? controlledState.selectedRevision
    : selectedState.scopeKey === scopeKey
      ? selectedState.selectedRevision
      : undefined;
}

interface GitHistoryRefCatalog {
  readonly data: Pick<VcsListHistoryRefsResult, "isComplete" | "nextCursor"> | null | undefined;
  readonly refs: ReadonlyArray<VcsHistoryRef>;
}

export function resolveGitHistoryRevision(input: {
  readonly selectedRevision: GitHistoryRevisionState | null | undefined;
  readonly currentRef: VcsHistoryRef | null | undefined;
  readonly localRefError: string | null;
  readonly filter: string;
  readonly local: GitHistoryRefCatalog;
  readonly remote: GitHistoryRefCatalog;
  readonly tags: GitHistoryRefCatalog;
}) {
  const { currentRef, selectedRevision } = input;
  const defaultSelection =
    currentRef === undefined
      ? input.localRefError === null
        ? undefined
        : null
      : currentRef === null
        ? null
        : { label: currentRef.name, revision: `refs/heads/${currentRef.name}` };
  const selectedRefWasRemoved = (() => {
    if (selectedRevision === undefined || selectedRevision === null || input.filter.length > 0)
      return false;
    for (const [prefix, catalog] of [
      ["refs/heads/", input.local],
      ["refs/remotes/", input.remote],
      ["refs/tags/", input.tags],
    ] as const) {
      if (selectedRevision.revision.startsWith(prefix)) {
        return (
          catalog.data?.isComplete === true &&
          catalog.data.nextCursor === null &&
          !catalog.refs.some((ref) => selectedRevision.revision === `${prefix}${ref.name}`)
        );
      }
    }
    return false;
  })();
  return {
    selectedRefWasRemoved,
    selectedRevision:
      selectedRevision === undefined || selectedRefWasRemoved ? defaultSelection : selectedRevision,
  };
}
