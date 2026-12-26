import {
  WorkItemLinkError,
  WorkItemLinksInput,
  normalizeWorkItemLinkKey,
  type WorkItemLink,
  type WorkItemLinkInput,
  type WorkItemLinksResult,
  type WorkItemUnlinkInput,
} from "@t3tools/contracts/workItem";
import { type IssueDetail } from "@t3tools/contracts/issue";
import { type PullRequestDetail } from "@t3tools/contracts/pullRequest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import * as IssueService from "../issue/IssueService.ts";
import * as PullRequestService from "../pullRequest/PullRequestService.ts";

const MAX_LINKS = 100;

const LinkRow = Schema.Struct({
  issueProvider: Schema.String,
  issueUrl: Schema.String,
  issueDisplayKey: Schema.String,
  issueTitle: Schema.String,
  pullRequestProvider: Schema.String,
  pullRequestUrl: Schema.String,
  pullRequestRepository: Schema.String,
  pullRequestNumber: Schema.Finite,
  pullRequestTitle: Schema.String,
});

const fromRow = (row: typeof LinkRow.Type): WorkItemLink => ({
  issue: {
    provider: row.issueProvider,
    url: row.issueUrl,
    displayKey: row.issueDisplayKey,
    title: row.issueTitle,
  },
  pullRequest: {
    provider: row.pullRequestProvider,
    url: row.pullRequestUrl,
    repository: row.pullRequestRepository,
    number: row.pullRequestNumber,
    title: row.pullRequestTitle,
  },
});

const failure = (operation: WorkItemLinkError["operation"], detail: string) => (cause: unknown) =>
  new WorkItemLinkError({ operation, detail, cause });

export class WorkItemLinks extends Context.Service<
  WorkItemLinks,
  {
    readonly list: (
      input: WorkItemLinksInput,
    ) => Effect.Effect<WorkItemLinksResult, WorkItemLinkError>;
    readonly link: (input: WorkItemLinkInput) => Effect.Effect<WorkItemLink, WorkItemLinkError>;
    readonly unlink: (input: WorkItemUnlinkInput) => Effect.Effect<void, WorkItemLinkError>;
  }
>()("t3/workItems/WorkItemLinks") {}

export const make = Effect.fn("WorkItemLinks.make")(function* <E>(
  readItems: (
    input: WorkItemLinkInput,
  ) => Effect.Effect<
    readonly [
      Pick<IssueDetail, "tracker" | "url" | "displayKey" | "title">,
      Pick<PullRequestDetail, "provider" | "url" | "repository" | "number" | "title">,
    ],
    E
  >,
) {
  const sql = yield* SqlClient.SqlClient;

  const listRows = SqlSchema.findAll({
    Request: WorkItemLinksInput,
    Result: LinkRow,
    execute: ({ source }) => {
      const key = normalizeWorkItemLinkKey(source);
      return sql`
      SELECT
        issue_provider AS "issueProvider",
        issue_url AS "issueUrl",
        issue_display_key AS "issueDisplayKey",
        issue_title AS "issueTitle",
        pull_request_provider AS "pullRequestProvider",
        pull_request_url AS "pullRequestUrl",
        pull_request_repository AS "pullRequestRepository",
        pull_request_number AS "pullRequestNumber",
        pull_request_title AS "pullRequestTitle"
      FROM work_item_links
      WHERE (issue_provider = ${key.provider} AND issue_url = ${key.url})
        OR (pull_request_provider = ${key.provider} AND pull_request_url = ${key.url})
      ORDER BY issue_provider, issue_url, pull_request_provider, pull_request_url
      LIMIT ${MAX_LINKS + 1}
    `;
    },
  });

  return WorkItemLinks.of({
    list: Effect.fn("WorkItemLinks.list")((input) =>
      listRows(input).pipe(
        Effect.map((rows) => ({
          links: rows.slice(0, MAX_LINKS).map(fromRow),
          truncated: rows.length > MAX_LINKS,
        })),
        Effect.mapError(failure("list", "Could not read saved links.")),
      ),
    ),
    link: Effect.fn("WorkItemLinks.link")(function* (input) {
      const [issue, pullRequest] = yield* readItems(input).pipe(
        Effect.mapError(failure("link", "Could not read both work items.")),
      );
      const link: WorkItemLink = {
        issue: {
          ...normalizeWorkItemLinkKey({ provider: issue.tracker, url: issue.url }),
          displayKey: issue.displayKey,
          title: issue.title,
        },
        pullRequest: {
          ...normalizeWorkItemLinkKey({ provider: pullRequest.provider, url: pullRequest.url }),
          repository: pullRequest.repository,
          number: pullRequest.number,
          title: pullRequest.title,
        },
      };
      yield* sql`
          INSERT INTO work_item_links (
            issue_provider, issue_url, issue_display_key, issue_title,
            pull_request_provider, pull_request_url, pull_request_repository,
            pull_request_number, pull_request_title
          ) VALUES (
            ${link.issue.provider}, ${link.issue.url}, ${link.issue.displayKey},
            ${link.issue.title}, ${link.pullRequest.provider},
            ${link.pullRequest.url}, ${link.pullRequest.repository},
            ${link.pullRequest.number}, ${link.pullRequest.title}
          )
          ON CONFLICT (issue_provider, issue_url, pull_request_provider, pull_request_url)
          DO UPDATE SET
            issue_display_key = excluded.issue_display_key,
            issue_title = excluded.issue_title,
            pull_request_repository = excluded.pull_request_repository,
            pull_request_number = excluded.pull_request_number,
            pull_request_title = excluded.pull_request_title
        `.pipe(Effect.mapError(failure("link", "Could not save the link.")));
      return link;
    }),
    unlink: Effect.fn("WorkItemLinks.unlink")((input) => {
      const issue = normalizeWorkItemLinkKey(input.issue);
      const pullRequest = normalizeWorkItemLinkKey(input.pullRequest);
      return sql`
        DELETE FROM work_item_links
        WHERE issue_provider = ${issue.provider}
          AND issue_url = ${issue.url}
          AND pull_request_provider = ${pullRequest.provider}
          AND pull_request_url = ${pullRequest.url}
      `.pipe(Effect.asVoid, Effect.mapError(failure("unlink", "Could not remove the link.")));
    }),
  });
});

export const layer = Layer.effect(
  WorkItemLinks,
  Effect.gen(function* () {
    const issues = yield* IssueService.IssueService;
    const pullRequests = yield* PullRequestService.PullRequestService;
    return yield* make((input) => {
      const issueRef = input.issue;
      const readIssue =
        "url" in issueRef
          ? issues
              .resolveUrl(issueRef.url, issueRef.projectId)
              .pipe(
                Effect.flatMap((resolved) =>
                  resolved.issue === undefined
                    ? issues.detail(resolved)
                    : Effect.succeed(resolved.issue),
                ),
              )
          : issues.detail(issueRef);
      return Effect.all([
        readIssue,
        pullRequests.withRoutingCredential(
          input.pullRequest,
          pullRequests.detail(input.pullRequest),
        ),
      ]);
    });
  }),
);
