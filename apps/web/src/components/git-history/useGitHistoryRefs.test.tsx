import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type VcsHistoryRef } from "@t3tools/contracts/git";
import { describe, expect, it } from "vite-plus/test";

import { buildGitRefTree } from "../../lib/gitRefTree";
import { buildRefPaneRows } from "./GitHistoryRefsPane";
import {
  favoriteGitHistoryRefs,
  gitHistoryFavoriteStorageKey,
  resolveGitHistoryRevision,
  scopedGitHistoryRevision,
  shouldLoadGitHistoryRefs,
  toggleGitHistoryFavorite,
} from "./gitHistoryRefs.logic";

const environmentId = EnvironmentId.make("environment-local");

function ref(name: string, isRemote = false): VcsHistoryRef {
  return { current: false, isDefault: false, isRemote, name, worktreePath: null };
}

describe("Git History refs", () => {
  it("shares favorite storage across worktrees of one repository and isolates environments", () => {
    const repositoryKey = "shared-repository";
    const firstWorktreeKey = gitHistoryFavoriteStorageKey(environmentId, repositoryKey);
    expect(firstWorktreeKey).toBe(
      "t3code:git-history-favorites:v1:environment-local:shared-repository",
    );
    expect(
      gitHistoryFavoriteStorageKey(EnvironmentId.make("environment-remote"), repositoryKey),
    ).not.toBe(firstWorktreeKey);
  });

  it("keeps all 10k loaded refs in the virtual-list model", () => {
    const localRefs = Array.from({ length: 5_000 }, (_, index) => ref(`feature-${index}`));
    const remoteRefs = Array.from({ length: 5_000 }, (_, index) => ref(`origin-${index}`, true));
    const rows = buildRefPaneRows({
      localRefTree: buildGitRefTree(localRefs),
      remoteRefTree: buildGitRefTree(remoteRefs),
      tagRefTree: [],
      favoriteRefs: [],
      expandedRefKeys: new Set(["section:local", "section:remote"]),
      filterActive: false,
      hasMoreRefs: false,
      refPaginationError: null,
    });
    expect(rows).toHaveLength(10_005);
    expect(rows.filter((row) => row.kind === "ref").map((row) => row.node.ref.name)).toEqual([
      ...localRefs.map((entry) => entry.name).toSorted(),
      ...remoteRefs.map((entry) => entry.name).toSorted(),
    ]);
  });

  it("scopes favorite storage and toggles branch membership", () => {
    expect(gitHistoryFavoriteStorageKey(environmentId, "C:/workspace")).toBe(
      "t3code:git-history-favorites:v1:environment-local:C:/workspace",
    );
    expect(toggleGitHistoryFavorite([], "feature/favorite")).toEqual(["feature/favorite"]);
    expect(toggleGitHistoryFavorite(["feature/favorite"], "feature/favorite")).toEqual([]);
  });

  it.each([
    { currentRef: undefined, error: null, expected: undefined },
    { currentRef: undefined, error: "Offline", expected: null },
    { currentRef: null, error: null, expected: null },
    {
      currentRef: ref("main"),
      error: null,
      expected: { label: "main", revision: "refs/heads/main" },
    },
  ])(
    "resolves the initial selection only once the current ref resolves: $expected",
    ({ currentRef, error, expected }) => {
      const catalog = { refs: [], data: null };
      expect(
        resolveGitHistoryRevision({
          selectedRevision: undefined,
          currentRef,
          localRefError: error,
          filter: "",
          local: catalog,
          remote: catalog,
          tags: catalog,
        }).selectedRevision,
      ).toEqual(expected);
    },
  );

  it("does not carry a selected revision into a new unresolved scope", () => {
    const selectedRevision = { label: "feature/selected", revision: "refs/heads/feature/selected" };
    expect(
      scopedGitHistoryRevision("other-workspace", { scopeKey: "workspace", selectedRevision }),
    ).toBeUndefined();
    expect(scopedGitHistoryRevision("workspace", { scopeKey: "workspace", selectedRevision })).toBe(
      selectedRevision,
    );
  });

  it.each([
    { namespace: "remote", revision: "refs/remotes/origin/main" },
    { namespace: "tags", revision: "refs/tags/release" },
  ] as const)(
    "loads a collapsed selected $namespace namespace for removal recovery",
    ({ namespace, revision }) => {
      expect(
        shouldLoadGitHistoryRefs(namespace, "", new Set(), { label: revision, revision }),
      ).toBe(true);
      expect(shouldLoadGitHistoryRefs(namespace, "", new Set(), undefined)).toBe(false);
      expect(shouldLoadGitHistoryRefs(namespace, "filter", new Set(), undefined)).toBe(true);
    },
  );

  it("filters favorite projection inputs before rendering rows", () => {
    const refs = [ref("feature/favorite"), ref("feature/hidden")];
    expect(
      favoriteGitHistoryRefs(refs, new Set(refs.map((entry) => entry.name)), "favorite").map(
        (entry) => entry.name,
      ),
    ).toEqual(["feature/favorite"]);
  });

  it.each([
    { isComplete: true, nextCursor: null, filter: "", removed: true },
    { isComplete: false, nextCursor: null, filter: "", removed: false },
    { isComplete: true, nextCursor: "next", filter: "", removed: false },
    { isComplete: true, nextCursor: null, filter: "query", removed: false },
  ])(
    "recovers a removed ref only from a complete unfiltered snapshot: $removed",
    ({ isComplete, nextCursor, filter, removed }) => {
      const selectedRevision = { label: "removed", revision: "refs/heads/removed" };
      const catalog = { refs: [], data: { isComplete, nextCursor } };
      const result = resolveGitHistoryRevision({
        selectedRevision,
        currentRef: ref("main"),
        localRefError: null,
        filter,
        local: catalog,
        remote: catalog,
        tags: catalog,
      });
      expect(result.selectedRefWasRemoved).toBe(removed);
      expect(result.selectedRevision).toEqual(
        removed ? { label: "main", revision: "refs/heads/main" } : selectedRevision,
      );
    },
  );
});
