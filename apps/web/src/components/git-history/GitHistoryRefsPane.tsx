import type { VcsHistoryRef } from "@t3tools/contracts/git";
import { LegendList } from "@legendapp/list/react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  DownloadIcon,
  FolderIcon,
  FolderOpenIcon,
  GitBranchIcon,
  GitCommitHorizontalIcon,
  LoaderCircleIcon,
  RefreshCwIcon,
  UploadIcon,
  SearchIcon,
  StarIcon,
  TagIcon,
  XIcon,
} from "lucide-react";
import type { CSSProperties } from "react";
import { T, msg, useGT, useMessages } from "gt-react";

import type { GitRefTreeNode } from "../../lib/gitRefTree";
import { cn } from "../../lib/utils";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";
import type { RefTreeProps } from "./GitHistoryVisualTypes";
import { resolveGitHistorySyncActions } from "./GitHistorySyncToolbar.logic";

type RefPaneRow =
  | { readonly kind: "all"; readonly key: "all" }
  | { readonly kind: "current"; readonly key: "current" }
  | {
      readonly kind: "ref";
      readonly key: string;
      readonly node: Extract<GitRefTreeNode, { readonly kind: "ref" }>;
      readonly namespace: "heads";
      readonly depth: number;
      readonly projectedFavorite: true;
    }
  | {
      readonly kind: "section";
      readonly key: string;
      readonly label: string;
      readonly count: number;
      readonly open: boolean;
    }
  | {
      readonly kind: "folder";
      readonly key: string;
      readonly label: string;
      readonly path: string;
      readonly depth: number;
      readonly open: boolean;
    }
  | {
      readonly kind: "ref";
      readonly key: string;
      readonly node: Extract<GitRefTreeNode, { readonly kind: "ref" }>;
      readonly namespace: RefTreeProps["namespace"];
      readonly depth: number;
      readonly projectedFavorite?: false;
    }
  | { readonly kind: "empty"; readonly key: "empty" }
  | { readonly kind: "error"; readonly key: "error"; readonly message: string }
  | { readonly kind: "load-more"; readonly key: "load-more" };

function appendRefTreeRows(
  rows: RefPaneRow[],
  nodes: ReadonlyArray<GitRefTreeNode>,
  section: string,
  namespace: RefTreeProps["namespace"],
  expanded: ReadonlySet<string>,
  filterActive: boolean,
  depth = 0,
): number {
  let count = 0;
  for (const node of nodes) {
    if (node.kind === "ref") {
      count += 1;
      rows.push({ kind: "ref", key: `refs/${namespace}/${node.ref.name}`, node, namespace, depth });
      continue;
    }
    const key = `${section}:${node.path}`;
    const open = filterActive || expanded.has(key);
    rows.push({ kind: "folder", key, label: node.name, path: node.path, depth, open });
    if (open)
      count += appendRefTreeRows(
        rows,
        node.children,
        section,
        namespace,
        expanded,
        filterActive,
        depth + 1,
      );
    else count += countRefTreeRefs(node.children);
  }
  return count;
}

function countRefTreeRefs(nodes: ReadonlyArray<GitRefTreeNode>): number {
  return nodes.reduce(
    (total, node) => total + (node.kind === "ref" ? 1 : countRefTreeRefs(node.children)),
    0,
  );
}

export function buildRefPaneRows(props: {
  readonly localRefTree: ReadonlyArray<GitRefTreeNode>;
  readonly favoriteRefs: ReadonlyArray<VcsHistoryRef>;
  readonly remoteRefTree: ReadonlyArray<GitRefTreeNode>;
  readonly tagRefTree: ReadonlyArray<GitRefTreeNode>;
  readonly expandedRefKeys: ReadonlySet<string>;
  readonly filterActive: boolean;
  readonly hasMoreRefs: boolean;
  readonly refPaginationError: string | null;
}): ReadonlyArray<RefPaneRow> {
  const rows: RefPaneRow[] = [
    { kind: "all", key: "all" },
    { kind: "current", key: "current" },
  ];
  rows.push(
    ...props.favoriteRefs.map((ref) => ({
      kind: "ref" as const,
      key: `favorite:refs/heads/${ref.name}`,
      node: { kind: "ref" as const, name: ref.name, ref },
      namespace: "heads" as const,
      depth: 0,
      projectedFavorite: true as const,
    })),
  );
  for (const section of [
    {
      label: msg("Local"),
      section: "local",
      nodes: props.localRefTree,
      namespace: "heads" as const,
    },
    {
      label: msg("Remote"),
      section: "remote",
      nodes: props.remoteRefTree,
      namespace: "remotes" as const,
    },
    { label: msg("Tags"), section: "tags", nodes: props.tagRefTree, namespace: "tags" as const },
  ]) {
    const open = props.filterActive || props.expandedRefKeys.has(`section:${section.section}`);
    const sectionRows: RefPaneRow[] = [];
    const count = open
      ? appendRefTreeRows(
          sectionRows,
          section.nodes,
          section.section,
          section.namespace,
          props.expandedRefKeys,
          props.filterActive,
        )
      : countRefTreeRefs(section.nodes);
    rows.push({
      kind: "section",
      key: `section:${section.section}`,
      label: section.label,
      count,
      open,
    });
    if (open) rows.push(...sectionRows);
  }
  if (
    props.filterActive &&
    props.localRefTree.length + props.remoteRefTree.length + props.tagRefTree.length === 0
  )
    rows.push({ kind: "empty", key: "empty" });
  if (props.refPaginationError)
    rows.push({ kind: "error", key: "error", message: props.refPaginationError });
  if (props.hasMoreRefs) rows.push({ kind: "load-more", key: "load-more" });
  return rows;
}

export function GitRefsPane(props: {
  className?: string;
  style?: CSSProperties;
  id?: string;
  refFilter: string;
  onRefFilterChange: (value: string) => void;
  selectedRevision: { label: string; revision: string } | null;
  onSelectAll: () => void;
  currentRef: VcsHistoryRef | null | undefined;
  onSelectRef: (label: string, revision: string) => void;
  normalizedRefFilter: string;
  localRefTree: ReadonlyArray<GitRefTreeNode>;
  favoriteRefs: ReadonlyArray<VcsHistoryRef>;
  remoteRefTree: ReadonlyArray<GitRefTreeNode>;
  tagRefTree: ReadonlyArray<GitRefTreeNode>;
  expandedRefKeys: ReadonlySet<string>;
  onToggleRefKey: (key: string) => void;
  sharedRefTreeProps: Omit<RefTreeProps, "nodes" | "namespace" | "section">;
  hasMoreRefs: boolean;
  isFetchingMoreRefs: boolean;
  isRefSnapshotComplete: boolean;
  onLoadMoreRefs: () => void;
  refPaginationError: string | null;
  onRetryRefs: () => void;
  onClose?: () => void;
  selectedRef?: VcsHistoryRef | null;
  onSync?: (action: "fetch" | "pull" | "push") => void;
  canSync?: boolean;
  syncPendingAction?: "fetch" | "pull" | "push" | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const rows = buildRefPaneRows({
    localRefTree: props.localRefTree,
    favoriteRefs: props.favoriteRefs,
    remoteRefTree: props.remoteRefTree,
    tagRefTree: props.tagRefTree,
    expandedRefKeys: props.expandedRefKeys,
    filterActive: props.normalizedRefFilter.length > 0,
    hasMoreRefs: props.hasMoreRefs,
    refPaginationError: props.refPaginationError,
  });
  return (
    <aside
      id={props.id}
      style={props.style}
      className={cn(
        "flex w-[24%] min-w-48 max-w-72 shrink-0 flex-col overflow-hidden border-r border-border/60 bg-muted/15",
        props.className,
      )}
      aria-label={gt`Branches and tags`}
    >
      {props.onClose ? (
        <div className="flex h-10 shrink-0 items-center justify-between border-b border-border/60 px-3">
          <span className="text-xs font-medium">
            <T>Branches and tags</T>
          </span>
          <Button
            size="icon-xs"
            variant="ghost"
            onClick={props.onClose}
            aria-label={gt`Close branches and tags`}
          >
            <XIcon className="size-3.5" />
          </Button>
        </div>
      ) : null}
      <div className="relative shrink-0 border-b border-border/50 p-2">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-4 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <input
          autoFocus={props.onClose ? true : undefined}
          className="h-7 w-full rounded border border-input bg-background/30 pr-2 pl-7 text-2xs outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/25"
          value={props.refFilter}
          onChange={(event) => props.onRefFilterChange(event.target.value)}
          placeholder={gt`Branch or tag`}
          aria-label={gt`Filter branches and tags`}
        />
      </div>
      {!props.isRefSnapshotComplete ? (
        <p
          role="status"
          className="shrink-0 border-b border-border/50 px-3 py-1.5 text-3xs text-muted-foreground"
        >
          <T>Showing the first 10,000 matching refs.</T>
        </p>
      ) : null}
      <div className="min-h-0 flex-1 px-2 py-1">
        <LegendList<RefPaneRow>
          recycleItems
          data={rows}
          keyExtractor={(row) => row.key}
          getItemType={(row) => row.kind}
          estimatedItemSize={26}
          drawDistance={312}
          className="h-full"
          renderItem={({ item: row }) => {
            if (row.kind === "all")
              return (
                <button
                  type="button"
                  className={cn(
                    "flex h-7 w-full min-w-0 items-center gap-1.5 rounded px-1 text-left text-2xs hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40",
                    props.selectedRevision === null && "bg-accent/70 font-medium text-foreground",
                  )}
                  onClick={props.onSelectAll}
                  aria-pressed={props.selectedRevision === null}
                >
                  <GitCommitHorizontalIcon className="size-3.5 shrink-0" />
                  <span className="truncate">
                    <T>All refs</T>
                  </span>
                </button>
              );
            if (row.kind === "current")
              return (
                <button
                  type="button"
                  className="flex h-7 w-full min-w-0 items-center gap-1.5 rounded px-1 text-left text-2xs text-foreground/90 hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40 disabled:opacity-50"
                  disabled={props.currentRef === null || props.currentRef === undefined}
                  onClick={() =>
                    props.currentRef &&
                    props.onSelectRef(props.currentRef.name, `refs/heads/${props.currentRef.name}`)
                  }
                >
                  <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate">
                    <T>HEAD (Current Branch)</T>
                  </span>
                </button>
              );
            if (row.kind === "section")
              return (
                <button
                  type="button"
                  className="flex h-7 w-full items-center gap-1 px-1 text-left text-3xs font-medium tracking-wide text-muted-foreground uppercase hover:text-foreground"
                  onClick={() => props.onToggleRefKey(row.key)}
                  aria-expanded={row.open}
                >
                  {row.open ? (
                    <ChevronDownIcon className="size-3" />
                  ) : (
                    <ChevronRightIcon className="size-3" />
                  )}
                  {m(row.label)}
                  <span className="ml-auto font-normal tabular-nums text-muted-foreground/70">
                    {row.count}
                  </span>
                </button>
              );
            if (row.kind === "folder")
              return (
                <button
                  type="button"
                  className="flex h-6 w-full min-w-0 items-center gap-1 rounded px-1 text-left text-2xs text-foreground/80 hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                  style={{ paddingLeft: `${row.depth * 14 + 4}px` }}
                  onClick={() => props.onToggleRefKey(row.key)}
                  aria-expanded={row.open}
                >
                  {row.open ? (
                    <ChevronDownIcon className="size-3 shrink-0" />
                  ) : (
                    <ChevronRightIcon className="size-3 shrink-0" />
                  )}
                  {row.open ? (
                    <FolderOpenIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  ) : (
                    <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="truncate">{row.label}</span>
                </button>
              );
            if (row.kind === "ref") {
              const revision = `refs/${row.namespace}/${row.node.ref.name}`;
              const selected = props.sharedRefTreeProps.selectedRevision === revision;
              const aheadCount = row.node.ref.aheadCount ?? 0;
              const behindCount = row.node.ref.behindCount ?? 0;
              const upstreamName = row.node.ref.upstreamName ?? gt`the configured upstream`;
              const syncDescription = [
                row.node.ref.isDefault ? gt`Default branch` : null,
                aheadCount > 0
                  ? gt`${{ count: aheadCount }} commits ahead of upstream ${{ upstreamName }}`
                  : null,
                behindCount > 0
                  ? gt`${{ count: behindCount }} commits behind upstream ${{ upstreamName }}`
                  : null,
              ]
                .filter((description): description is string => description !== null)
                .join(". ");
              return (
                <div
                  className="group flex h-6 w-full min-w-0 items-center gap-1 text-2xs text-foreground/80"
                  style={{ paddingLeft: `${row.projectedFavorite ? 4 : row.depth * 14 + 20}px` }}
                >
                  <button
                    type="button"
                    className={cn(
                      "flex min-w-0 flex-1 items-center gap-1.5 rounded text-left hover:bg-accent/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40",
                      selected && "bg-accent/70 font-medium text-foreground",
                    )}
                    onClick={() => props.sharedRefTreeProps.onSelect(row.node.ref.name, revision)}
                    aria-pressed={selected}
                    aria-label={
                      syncDescription
                        ? `${row.node.ref.name}. ${syncDescription}.`
                        : row.node.ref.name
                    }
                  >
                    {row.node.ref.isDefault ? (
                      <StarIcon className="size-3 shrink-0 fill-warning-foreground text-warning-foreground" />
                    ) : row.namespace === "tags" ? (
                      <TagIcon className="size-3 shrink-0 text-warning-foreground" />
                    ) : (
                      <GitBranchIcon
                        className={cn("size-3 shrink-0", row.node.ref.current && "text-foreground")}
                      />
                    )}
                    <span className="truncate">{row.node.name}</span>
                  </button>
                  {row.namespace === "heads" ? (
                    <button
                      type="button"
                      className={cn(
                        "shrink-0 rounded text-muted-foreground hover:text-warning-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40",
                        props.sharedRefTreeProps.favoriteBranches.has(row.node.ref.name)
                          ? "text-warning-foreground"
                          : "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                      )}
                      aria-label={
                        props.sharedRefTreeProps.favoriteBranches.has(row.node.ref.name)
                          ? gt`Remove ${{ name: row.node.ref.name }} from favorites`
                          : gt`Add ${{ name: row.node.ref.name }} to favorites`
                      }
                      onClick={() => props.sharedRefTreeProps.onToggleFavorite(row.node.ref.name)}
                    >
                      <StarIcon
                        className={cn(
                          "size-3",
                          props.sharedRefTreeProps.favoriteBranches.has(row.node.ref.name) &&
                            "fill-warning-foreground text-warning-foreground",
                        )}
                      />
                    </button>
                  ) : null}
                  {aheadCount > 0 || behindCount > 0 ? (
                    <span className="flex shrink-0 items-center gap-1 text-3xs">
                      {aheadCount > 0 ? (
                        <span className="flex items-center text-success-foreground">
                          <ArrowUpIcon className="size-2.5" />
                          {aheadCount > 99 ? "99+" : aheadCount}
                        </span>
                      ) : null}
                      {behindCount > 0 ? (
                        <span className="flex items-center text-info-foreground">
                          <ArrowDownIcon className="size-2.5" />
                          {behindCount > 99 ? "99+" : behindCount}
                        </span>
                      ) : null}
                    </span>
                  ) : null}
                </div>
              );
            }
            if (row.kind === "empty")
              return (
                <p className="px-2 py-4 text-center text-2xs text-muted-foreground">
                  <T>No matching branches or tags.</T>
                </p>
              );
            if (row.kind === "error")
              return (
                <div className="mt-2 flex items-center justify-between gap-2 rounded border border-destructive/30 bg-destructive/5 px-2 py-1.5 text-2xs text-destructive">
                  <span className="min-w-0 truncate">{row.message}</span>
                  <Button
                    size="xs"
                    variant="ghost"
                    className="relative"
                    onClick={props.onRetryRefs}
                  >
                    <T>Retry refs</T>
                  </Button>
                </div>
              );
            return (
              <Button
                size="xs"
                variant="ghost"
                className="relative"
                onClick={props.onLoadMoreRefs}
                disabled={props.isFetchingMoreRefs}
              >
                {props.isFetchingMoreRefs ? gt`Loading more refs…` : gt`Load more refs`}
              </Button>
            );
          }}
        />
      </div>
      <div className="flex shrink-0 items-center justify-center gap-2 border-t border-border/60 bg-background/80 p-2">
        {resolveGitHistorySyncActions(props.selectedRef ?? null, m).map(
          ({ action, count, disabled, tooltip }) => {
            const Icon =
              action === "fetch" ? RefreshCwIcon : action === "pull" ? DownloadIcon : UploadIcon;
            const actionPending = props.syncPendingAction === action;
            const actionDisabled =
              props.canSync === false ||
              disabled ||
              (props.syncPendingAction !== undefined && props.syncPendingAction !== null);
            const actionLabel = { fetch: gt`Fetch`, pull: gt`Pull`, push: gt`Push` }[action];
            const pendingLabel = { fetch: gt`Fetching`, pull: gt`Pulling`, push: gt`Pushing` }[
              action
            ];
            const actionDescription = {
              fetch: actionPending ? gt`Fetching selected branch` : gt`Fetch selected branch`,
              pull: actionPending ? gt`Pulling selected branch` : gt`Pull selected branch`,
              push: actionPending ? gt`Pushing selected branch` : gt`Push selected branch`,
            }[action];
            return (
              <Tooltip key={action}>
                <TooltipTrigger
                  render={
                    <span
                      className="flex shrink-0 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/40"
                      tabIndex={actionDisabled ? 0 : undefined}
                    />
                  }
                >
                  <Button
                    size="icon-sm"
                    variant="outline"
                    disabled={actionDisabled}
                    onClick={() => props.onSync?.(action)}
                    aria-busy={actionPending || undefined}
                    aria-label={actionDescription}
                    className="relative"
                  >
                    {actionPending ? (
                      <LoaderCircleIcon
                        className={cn(
                          "size-3.5 animate-spin",
                          action === "push" ? "text-success-foreground" : "text-info-foreground",
                        )}
                      />
                    ) : (
                      <Icon
                        className={cn(
                          "size-3.5",
                          actionDisabled
                            ? "text-muted-foreground"
                            : action === "push"
                              ? "text-success-foreground"
                              : "text-info-foreground",
                        )}
                      />
                    )}
                    {count > 0 ? (
                      <span
                        className={cn(
                          "absolute -right-1 -bottom-1 rounded bg-muted px-0.5 text-3xs tabular-nums",
                          actionDisabled
                            ? "text-muted-foreground"
                            : action === "push"
                              ? "text-success-foreground"
                              : "text-info-foreground",
                        )}
                      >
                        {count > 99 ? "99+" : count}
                      </span>
                    ) : null}
                  </Button>
                </TooltipTrigger>
                <TooltipPopup side="top">
                  {actionPending
                    ? gt`${{ pendingLabel }} selected branch.`
                    : gt`${{ actionLabel }}: ${{ tooltip }}`}
                </TooltipPopup>
              </Tooltip>
            );
          },
        )}
      </div>
    </aside>
  );
}
