import {
  WorkItemMatchError,
  type WorkItemMatchInput,
  type WorkItemMatchResult,
  type WorkItemTaskSourceRef,
} from "@t3tools/contracts/workItem";
import { type IssueDetail, type IssueError } from "@t3tools/contracts/issue";
import { type PullRequestDetail } from "@t3tools/contracts/pullRequest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as IssueService from "../issue/IssueService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import * as WorkItemLinks from "./WorkItemLinks.ts";
import {
  issueItem,
  pullRequestItem,
  selectWorkItemCandidates,
  resolveWorkItemMatches,
} from "./workItemMatching.ts";

export class WorkItemMatches extends Context.Service<
  WorkItemMatches,
  {
    readonly find: (
      input: WorkItemMatchInput,
    ) => Effect.Effect<WorkItemMatchResult, WorkItemMatchError>;
  }
>()("t3/workItems/WorkItemMatches") {}

const make = Effect.gen(function* () {
  const issues = yield* IssueService.IssueService;
  const pullRequests = yield* PullRequestService.PullRequestService;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const generation = yield* TextGeneration.TextGeneration;
  const links = yield* WorkItemLinks.WorkItemLinks;

  const read = (
    source: WorkItemTaskSourceRef,
  ): Effect.Effect<
    IssueDetail | PullRequestDetail,
    IssueError | PullRequestService.PullRequestError
  > =>
    source.kind === "issue"
      ? issues.detail(source.reference)
      : pullRequests.withRoutingCredential(source.reference, pullRequests.detail(source.reference));

  const find = Effect.fn("WorkItemMatches.find")(function* ({
    source,
    relationship,
  }: WorkItemMatchInput) {
    const failure =
      (operation: WorkItemMatchError["operation"], detail: string) => (cause: unknown) =>
        new WorkItemMatchError({ operation, source, detail, cause });
    const detail = yield* read(source).pipe(
      Effect.mapError(failure("read-source", "Could not read the source work item.")),
    );
    const item = "tracker" in detail ? issueItem(detail) : pullRequestItem(detail);
    const projectId = source.reference.projectId;
    const candidateKind =
      relationship === "duplicate"
        ? source.kind
        : source.kind === "issue"
          ? "pull-request"
          : "issue";
    const state = relationship === "duplicate" ? "all" : "open";
    const readCandidates: Effect.Effect<
      {
        readonly entries: readonly (
          | ReturnType<typeof issueItem>
          | ReturnType<typeof pullRequestItem>
        )[];
        readonly errors: readonly unknown[];
      },
      IssueError | PullRequestService.PullRequestError
    > =
      candidateKind === "issue"
        ? issues
            .list({ projectId, state, limit: 50 })
            .pipe(
              Effect.map(({ entries, errors }) => ({ entries: entries.map(issueItem), errors })),
            )
        : pullRequests.list({ projectId, state, limit: 50 }).pipe(
            Effect.map(({ entries, errors }) => ({
              entries: entries.map(pullRequestItem),
              errors,
            })),
          );
    const listed = yield* readCandidates.pipe(
      Effect.mapError(failure("list-candidates", "Could not list candidate work items.")),
    );
    if (listed.entries.length === 0 && listed.errors.length > 0) {
      return yield* failure(
        "list-candidates",
        "Could not list candidate work items.",
      )(listed.errors);
    }

    const excluded: Array<{ readonly provider: string; readonly url: string }> = [];
    if (relationship === "related") {
      const saved = yield* links
        .list({ source: item })
        .pipe(Effect.mapError(failure("list-candidates", "Could not read saved work item links.")));
      for (const link of saved.links) {
        const linked = candidateKind === "issue" ? link.issue : link.pullRequest;
        excluded.push(linked);
      }
      const reported =
        "tracker" in detail ? detail.linkedPullRequests : (detail.linkedIssues ?? []);
      for (const linked of reported) excluded.push({ provider: item.provider, url: linked.url });
    }
    const candidates = selectWorkItemCandidates(item, detail.body, listed.entries, excluded);
    if (candidates.length === 0) return { matches: [] };

    const candidateDetails = yield* Effect.forEach(
      candidates,
      (candidate) =>
        read(candidate.source).pipe(
          Effect.map((result) => ({
            ...candidate,
            body: result.body,
            kind: candidate.source.kind,
          })),
          Effect.mapError(failure("read-candidate", `Could not read ${candidate.displayKey}.`)),
        ),
      { concurrency: 4 },
    );
    const project = yield* projects
      .getShell(projectId)
      .pipe(Effect.mapError(failure("generate", "Could not read the project.")));
    if (Option.isNone(project)) {
      return yield* failure("generate", "The project is no longer available.")(projectId);
    }
    const generated = yield* settings.getSettings.pipe(
      Effect.flatMap((settings) =>
        generation.findWorkItemMatches({
          cwd: project.value.workspaceRoot,
          relationship,
          source: { ...item, kind: source.kind, body: detail.body },
          candidates: candidateDetails,
          modelSelection: settings.textGenerationModelSelection,
        }),
      ),
      Effect.mapError(failure("generate", "Could not generate work item matches.")),
    );
    return resolveWorkItemMatches(candidates, generated);
  });

  return WorkItemMatches.of({ find });
});

export const layer = Layer.effect(WorkItemMatches, make);
