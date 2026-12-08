import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import {
  GitCommitDetails,
  GitHistoryCommit,
  VcsGetCommitDetailsInput,
  VcsGetHistoryInput,
  VcsHistoryRef,
  VcsHistorySyncInput,
  VcsHistorySyncResult,
  VcsListHistoryRefsInput,
  VcsListHistoryRefsResult,
  VcsListRefsInput,
  VcsListRefsResult,
} from "./git.ts";

const encodeVcsHistoryRef = Schema.encodeSync(VcsHistoryRef);
const decodeVcsHistoryRef = Schema.decodeUnknownSync(VcsHistoryRef);
const decodeVcsHistorySyncInput = Schema.decodeUnknownSync(VcsHistorySyncInput);
const decodeVcsHistorySyncResult = Schema.decodeUnknownSync(VcsHistorySyncResult);
const decodeVcsGetHistoryInput = Schema.decodeUnknownSync(VcsGetHistoryInput);
const decodeGitHistoryCommit = Schema.decodeUnknownSync(GitHistoryCommit);
const decodeGitCommitDetails = Schema.decodeUnknownSync(GitCommitDetails);

const decodeListRefsInput = Schema.decodeUnknownSync(VcsListRefsInput);

const decodeListRefsResult = Schema.decodeUnknownSync(VcsListRefsResult);

const decodeListHistoryRefsInput = Schema.decodeUnknownSync(VcsListHistoryRefsInput);
const decodeListHistoryRefsResult = Schema.decodeUnknownSync(VcsListHistoryRefsResult);

const decodeCommitDetailsInput = Schema.decodeUnknownSync(VcsGetCommitDetailsInput);

describe("VCS ref contracts", () => {
  it.each(["/repo/.git", null])("preserves the repository identity %s", (repositoryKey) => {
    const result = {
      refs: [],
      currentRef: null,
      isRepo: repositoryKey !== null,
      repositoryKey,
      hasPrimaryRemote: false,
      nextCursor: null,
      isComplete: true,
    };

    expect(decodeListHistoryRefsResult(result)).toEqual(result);
  });

  it("decodes History responses from older servers without a repository identity", () => {
    const result = {
      refs: [],
      currentRef: null,
      isRepo: true,
      hasPrimaryRemote: false,
      nextCursor: null,
      isComplete: true,
    };

    expect(decodeListHistoryRefsResult(result)).toEqual({ ...result, repositoryKey: null });
  });

  it.each(["", "   ", 42])("rejects invalid repository identity %s", (repositoryKey) => {
    const result = {
      refs: [],
      currentRef: null,
      isRepo: true,
      repositoryKey,
      hasPrimaryRemote: false,
      nextCursor: null,
      isComplete: true,
    };

    expect(() => decodeListHistoryRefsResult(result)).toThrow();
  });

  it("preserves the numeric cursor and result shape of vcs.listRefs", () => {
    expect(decodeListRefsInput({ cwd: "/repo", cursor: 20, query: "release" })).toEqual({
      cwd: "/repo",
      cursor: 20,
      query: "release",
    });
    expect(
      decodeListRefsResult({
        refs: [],
        isRepo: true,
        hasPrimaryRemote: false,
        nextCursor: 20,
        totalCount: 25,
      }).totalCount,
    ).toBe(25);
  });

  it("uses an opaque cursor only for vcs.listHistoryRefs", () => {
    expect(
      decodeListHistoryRefsInput({
        cwd: "/repo",
        cursor: "opaque-cursor",
        query: "Release",
        namespace: "tag",
      }),
    ).toEqual({
      cwd: "/repo",
      cursor: "opaque-cursor",
      query: "Release",
      namespace: "tag",
    });
    expect(() => decodeListRefsInput({ cwd: "/repo", cursor: "opaque-cursor" })).toThrow();
  });
});

describe("Git commit hashes", () => {
  it("accepts SHA-1 and SHA-256 object hashes", () => {
    expect(decodeCommitDetailsInput({ cwd: "/repo", hash: "a".repeat(40) }).hash).toHaveLength(40);
    expect(decodeCommitDetailsInput({ cwd: "/repo", hash: "b".repeat(64) }).hash).toHaveLength(64);
  });
});

describe("Git ref names", () => {
  const namesWithUnicodeWhitespace = ["origin/release/v2\u3000", "\u00a0release", "\u3000"];

  it.each(namesWithUnicodeWhitespace)(
    "preserves %j in history queries, refs, and commit labels",
    (name) => {
      const historyRef = {
        name,
        remoteName: name,
        upstreamName: `origin/${name}`,
        current: false,
        isDefault: false,
        worktreePath: null,
      };
      const sync = { action: "fetch", refName: name };
      const query = { cwd: "/repo", revision: `refs/heads/${name}` };
      const commit = {
        hash: "a".repeat(40),
        parentHashes: [],
        subject: "Initial commit",
        authorName: "Author",
        authorEmail: "author@example.com",
        authoredAt: "2026-04-20T00:00:00.000Z",
        refs: [`HEAD -> ${name}`, name],
      };

      expect(decodeVcsHistoryRef(encodeVcsHistoryRef(historyRef))).toEqual(historyRef);
      expect(decodeVcsHistorySyncInput({ ...sync, cwd: "/repo", namespace: "local" }).refName).toBe(
        name,
      );
      expect(decodeVcsHistorySyncResult(sync)).toEqual(sync);
      expect(decodeVcsGetHistoryInput(query)).toEqual(query);
      expect(decodeGitHistoryCommit(commit).refs).toEqual(commit.refs);
      expect(decodeGitCommitDetails({ ...commit, body: "" }).refs).toEqual(commit.refs);
    },
  );
});
