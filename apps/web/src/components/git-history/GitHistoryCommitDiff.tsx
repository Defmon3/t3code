import type { GitCommitChangedFile } from "@t3tools/contracts/git";
import { FileDiff, Virtualizer } from "@pierre/diffs/react";
import { FileDiffIcon, RefreshCwIcon } from "lucide-react";
import { T, useGT } from "gt-react";

import diffThemeCss from "../../lib/diffTheme.css?inline";
import { resolveDiffThemeName, resolveFileDiffPath } from "../../lib/diffRendering";
import { useTheme } from "../../hooks/useTheme";
import { Button } from "../ui/button";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { resolveGitHistoryCommitDiff } from "./GitHistoryCommitDiff.logic";

export function CommitDiffView(props: {
  hash: string;
  filePath?: string;
  files: ReadonlyArray<GitCommitChangedFile>;
  filesError: boolean;
  filesHasMore: boolean;
  filesLoading: boolean;
  diff: string | null;
  truncated: boolean;
  isPending: boolean;
  error: string | null;
  onBack: () => void;
  onSelectFile: (filePath?: string) => void;
  onRetry: () => void;
  onLoadMoreFiles: () => void;
  onRetryFiles: () => void;
}) {
  const gt = useGT();
  const { resolvedTheme } = useTheme();
  const renderable = resolveGitHistoryCommitDiff(props.hash, props.diff, props.filePath);
  const fileDiffs =
    renderable?.kind === "files"
      ? renderable.files.map((fileDiff) => (
          <div key={resolveFileDiffPath(fileDiff)}>
            <FileDiff
              fileDiff={fileDiff}
              options={{
                collapsed: false,
                diffStyle: "unified",
                lineDiffType: "none",
                overflow: "scroll",
                theme: resolveDiffThemeName(resolvedTheme),
                themeType: resolvedTheme,
                unsafeCSS: diffThemeCss,
              }}
            />
            {fileDiff.hunks.length === 0 ? (
              <div className="border-x border-b border-border/60 px-3 py-2 text-xs text-muted-foreground">
                <T>Binary or metadata-only change; no textual diff is available.</T>
              </div>
            ) : null}
          </div>
        ))
      : null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-9 shrink-0 flex-wrap items-center gap-2 border-b border-border/60 px-3 py-1">
        <Button size="xs" variant="ghost" onClick={props.onBack}>
          <T>Back to history</T>
        </Button>
        <FileDiffIcon className="size-3.5 text-muted-foreground" />
        <span className="truncate text-xs font-medium">
          {props.filePath ?? gt`Commit ${{ hash: props.hash.slice(0, 8) }}`}
        </span>
        <label className="ml-auto flex min-w-0 items-center gap-2 text-3xs text-muted-foreground">
          <span className="shrink-0">
            {props.filePath
              ? gt`${{ index: Math.max(1, props.files.findIndex((file) => file.path === props.filePath) + 1) }} of ${{ count: props.files.length }}`
              : gt`${{ count: props.files.length }} files`}
          </span>
          <Select
            value={props.filePath ?? ""}
            onValueChange={(value) => props.onSelectFile(value || undefined)}
          >
            <SelectTrigger size="xs" className="max-w-64" aria-label={gt`Select changed file`}>
              <SelectValue>{props.filePath ?? gt`All changed files`}</SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="">
                <T>All changed files</T>
              </SelectItem>
              {props.files.map((file) => (
                <SelectItem key={file.path} value={file.path}>
                  {file.path}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </label>
        {props.truncated ? (
          <span className="text-3xs text-warning-foreground">
            <T>truncated</T>
          </span>
        ) : null}
        {!props.filesError && (props.filesHasMore || props.filesLoading) ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={props.onLoadMoreFiles}
            disabled={props.filesLoading}
          >
            {props.filesLoading ? gt`Loading files…` : gt`Load more files`}
          </Button>
        ) : null}
        {props.filesError ? (
          <Button size="xs" variant="outline" onClick={props.onRetryFiles}>
            <T>Retry loading files</T>
          </Button>
        ) : null}
      </div>
      {props.isPending ? (
        <div className="flex h-full min-h-0 flex-1 items-center justify-center text-xs text-muted-foreground">
          <RefreshCwIcon className="mr-2 size-3.5 animate-spin" /> <T>Loading diff…</T>
        </div>
      ) : props.error ? (
        <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-2 text-xs text-destructive">
          <span>{props.error}</span>
          <Button size="xs" variant="outline" onClick={props.onRetry}>
            <T>Retry</T>
          </Button>
        </div>
      ) : renderable?.kind === "files" ? (
        renderable.layout === "single" ? (
          <div className="min-h-0 flex-1 overflow-auto p-2">
            <div className="diff-render-surface space-y-2">{fileDiffs}</div>
          </div>
        ) : (
          <Virtualizer
            className="min-h-0 flex-1 overflow-auto"
            contentClassName="diff-render-surface space-y-2 p-2"
            config={{ overscrollSize: 600, intersectionObserverMargin: 1200 }}
          >
            {fileDiffs}
          </Virtualizer>
        )
      ) : renderable?.kind === "raw" ? (
        <div className="min-h-0 flex-1 overflow-auto p-2">
          <pre className="overflow-auto whitespace-pre font-mono text-xs">{renderable.text}</pre>
        </div>
      ) : (
        <div className="flex h-full min-h-0 flex-1 items-center justify-center text-xs text-muted-foreground">
          <T>This commit has no textual diff.</T>
        </div>
      )}
    </div>
  );
}
