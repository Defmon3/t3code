import { describe, expect, it } from "vite-plus/test";

import { resolveGitHistoryCommitDiff } from "./GitHistoryCommitDiff.logic";

const commitHash = "0123456789abcdef";
const commitDiff = [
  "diff --git a/first.ts b/first.ts",
  "--- a/first.ts",
  "+++ b/first.ts",
  "@@ -1 +1 @@",
  "-before",
  "+after",
  "diff --git a/second.ts b/second.ts",
  "--- a/second.ts",
  "+++ b/second.ts",
  "@@ -1 +1 @@",
  "-before",
  "+after",
].join("\n");

describe("Git History commit diff", () => {
  it.each([
    { filePath: undefined, layout: "virtualized" },
    { filePath: "first.ts", layout: "single" },
  ])("uses the $layout layout while preserving the returned file order", ({ filePath, layout }) => {
    const result = resolveGitHistoryCommitDiff(commitHash, commitDiff, filePath);

    expect(result?.kind).toBe("files");
    if (result?.kind !== "files") throw new Error("Expected parsed commit files");
    expect(result.layout).toBe(layout);
    expect(result.files.map((file) => file.name)).toEqual(["first.ts", "second.ts"]);
  });

  it("keeps absent diffs empty and unparsed diffs visible as raw text", () => {
    expect(resolveGitHistoryCommitDiff(commitHash, null)).toBeNull();
    expect(resolveGitHistoryCommitDiff(commitHash, "unparsed diff")).toMatchObject({
      kind: "raw",
      text: "unparsed diff",
    });
  });
});
