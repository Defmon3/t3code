import * as Effect from "effect/Effect";
import * as Migrator from "effect/sql/Migrator";
import * as SqlClient from "effect/sql/SqlClient";

type MigrationRow = { readonly id: number; readonly name: string };

type MigrationManifest = ReadonlyArray<readonly [number, string]>;

const FIRST_NIGHTLY_REBASED_ID = 61;
export const CUSTOM_MIGRATIONS = [
  [61, "ProjectSkillShortcuts", () => import("./Migrations/061_ProjectSkillShortcuts.ts")],
  [62, "ProjectionThreadIssues", () => import("./Migrations/062_ProjectionThreadIssues.ts")],
  [63, "WorkItemLinks", () => import("./Migrations/063_WorkItemLinks.ts")],
  [
    109,
    "CanonicalizeLegacyThreadIssueLinks",
    () => import("./Migrations/109_CanonicalizeLegacyThreadIssueLinks.ts"),
  ],
  [110, "WorkItemLinkDisplayKeys", () => import("./Migrations/110_WorkItemLinkDisplayKeys.ts")],
] as const;

const customIds = new Set<number>(CUSTOM_MIGRATIONS.map(([id]) => id));

function nightlyMigrationPrefix(history: ReadonlyArray<MigrationRow>, manifest: MigrationManifest) {
  const nightly = history.filter((row) => row.id >= FIRST_NIGHTLY_REBASED_ID);
  const supported = manifest
    .filter(([id]) => id >= FIRST_NIGHTLY_REBASED_ID && !customIds.has(id))
    .slice(0, nightly.length);
  return nightly.every(
    (row, index) =>
      row.id === FIRST_NIGHTLY_REBASED_ID + index && row.name === supported[index]?.[1],
  )
    ? supported
    : [];
}

const rebaseNightlyMigrationSequence = Effect.fn("rebaseNightlyMigrationSequence")(function* (
  prefix: MigrationManifest,
) {
  const sql = yield* SqlClient.SqlClient;
  const lastRebased = prefix.at(-1);
  if (lastRebased === undefined) return [];
  if (prefix.length === 1) {
    yield* sql`DELETE FROM effect_sql_migrations WHERE migration_id = 61 AND name = 'PullRequestReviewGuides'`;
    return [];
  }
  // why: Moving the highest ids first leaves each destination free during a full nightly upgrade.
  for (const [index, [toId, name]] of [...prefix.entries()].reverse()) {
    const fromId = FIRST_NIGHTLY_REBASED_ID + index;
    yield* sql`
      UPDATE effect_sql_migrations SET migration_id = ${toId}
      WHERE migration_id = ${fromId} AND name = ${name}
    `;
  }
  const executed: Array<readonly [number, string]> = [];
  for (const [id, name, load] of CUSTOM_MIGRATIONS) {
    if (id > lastRebased[0]) break;
    const migration = yield* Effect.promise(async () => load());
    yield* Effect.mapError(
      migration.default,
      (cause) =>
        new Migrator.MigrationError({
          cause,
          kind: "Failed",
          message: `Migration "${id}_${name}" failed`,
        }),
    );
    yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (${id}, ${name})`;
    executed.push([id, name]);
  }
  return executed;
});

// Previews used V2 ids 53/54; preserve their schema and import progress while reserving main's ids.
function v2PreviewId(history: ReadonlyArray<MigrationRow>): number | "invalid" | undefined {
  const later = history.filter((row) => row.id >= 53);
  const legacy = later.find(
    (row) => row.name === "OrchestrationV2" && (row.id === 53 || row.id === 54),
  );
  if (!legacy) return undefined;
  const valid = later.every(
    (row) =>
      row === legacy ||
      (legacy.id === 54 &&
        ((row.id === 53 && row.name === "PullRequestFilesViewed") ||
          (row.id === 55 && row.name === "RemoveRedundantProjectionIndexes"))),
  );
  return valid ? legacy.id : "invalid";
}

/** The history as startup's preview reconciliation leaves it, or null when startup rejects it. */
export function reconciledV2PreviewHistory(
  history: ReadonlyArray<MigrationRow>,
  manifest: MigrationManifest,
): ReadonlyArray<MigrationRow> | null {
  const prefix = nightlyMigrationPrefix(history, manifest);
  if (prefix.length === 1) return history.filter((row) => row.id < FIRST_NIGHTLY_REBASED_ID);
  const lastRebased = prefix.at(-1);
  if (lastRebased !== undefined) {
    return [
      ...history.filter((row) => row.id < FIRST_NIGHTLY_REBASED_ID),
      ...CUSTOM_MIGRATIONS.filter(([id]) => id <= lastRebased[0]).map(([id, name]) => ({
        id,
        name,
      })),
      ...prefix.map(([id, name]) => ({ id, name })),
    ].sort((left, right) => left.id - right.id);
  }
  const issuePreview = history.find(
    (row) => row.name === "ProjectionThreadIssues" && [54, 57, 59, 60, 61].includes(row.id),
  );
  if (issuePreview) {
    const issueId = issuePreview.id;
    const valid =
      issueId === 54
        ? history
            .filter((row) => row.id >= 53)
            .every(
              (row) =>
                (row.id === 53 && row.name === "PullRequestFilesViewed") ||
                (row.id === 54 && row.name === "ProjectionThreadIssues") ||
                (row.id === 55 && row.name === "WorkItemLinks"),
            )
        : history.every(
            (row) => row.id <= issueId || (row.id === issueId + 1 && row.name === "WorkItemLinks"),
          );
    return valid
      ? history.filter(
          (row) =>
            !(row.id === issueId && row.name === "ProjectionThreadIssues") &&
            !(row.id === issueId + 1 && row.name === "WorkItemLinks"),
        )
      : null;
  }
  const previewId = v2PreviewId(history);
  if (previewId === undefined) return history;
  if (previewId === "invalid") return null;
  return [
    ...history.filter((row) => row.id < 53),
    { id: 53, name: "PullRequestFilesViewed" },
    { id: 54, name: "ProjectionThreadsAutoSettleDisabledAt" },
    { id: 55, name: "OrchestrationV2" },
    ...(history.some((row) => row.id === 55)
      ? [{ id: 56, name: "RemoveRedundantProjectionIndexes" }]
      : []),
  ];
}

export const reconcileV2PreviewMigration = Effect.fn("reconcileV2PreviewMigration")(function* (
  manifest: MigrationManifest,
) {
  const sql = yield* SqlClient.SqlClient;
  return yield* sql.withTransaction(
    Effect.gen(function* () {
      const tables = yield* sql`
        SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'effect_sql_migrations'
      `;
      if (tables.length === 0) return [];
      const history = yield* sql<{ readonly migration_id: number; readonly name: string }>`
        SELECT migration_id, name FROM effect_sql_migrations WHERE migration_id >= 53 ORDER BY migration_id
      `;
      const prefix = nightlyMigrationPrefix(
        history.map((row) => ({ id: row.migration_id, name: row.name })),
        manifest,
      );
      if (prefix.length > 0) return yield* rebaseNightlyMigrationSequence(prefix);
      const rebasedIssuePreview = history.find(
        (row) =>
          (row.migration_id === 57 ||
            row.migration_id === 59 ||
            row.migration_id === 60 ||
            row.migration_id === 61) &&
          row.name === "ProjectionThreadIssues",
      );
      if (rebasedIssuePreview) {
        const issueId = rebasedIssuePreview.migration_id;
        if (
          history.some(
            (row) =>
              row.migration_id > issueId &&
              !(row.migration_id === issueId + 1 && row.name === "WorkItemLinks"),
          )
        ) {
          return yield* new Migrator.MigrationError({
            kind: "BadState",
            message: "Cannot upgrade issue preview with unexpected later migrations.",
          });
        }
        yield* sql`DELETE FROM effect_sql_migrations
          WHERE (migration_id = ${issueId} AND name = 'ProjectionThreadIssues')
          OR (migration_id = ${issueId + 1} AND name = 'WorkItemLinks')`;
        return [];
      }
      const issuePreview = history.some(
        (row) => row.migration_id === 54 && row.name === "ProjectionThreadIssues",
      );
      if (issuePreview) {
        if (
          !history.every(
            (row) =>
              (row.migration_id === 53 && row.name === "PullRequestFilesViewed") ||
              (row.migration_id === 54 && row.name === "ProjectionThreadIssues") ||
              (row.migration_id === 55 && row.name === "WorkItemLinks"),
          )
        ) {
          return yield* new Migrator.MigrationError({
            kind: "BadState",
            message: "Cannot upgrade issue preview with unexpected later migrations.",
          });
        }
        yield* sql`DELETE FROM effect_sql_migrations
          WHERE (migration_id = 54 AND name = 'ProjectionThreadIssues')
          OR (migration_id = 55 AND name = 'WorkItemLinks')`;
        return [];
      }
      const previewId = v2PreviewId(
        history.map((row) => ({ id: row.migration_id, name: row.name })),
      );
      if (previewId === undefined) return [];
      if (previewId === "invalid") {
        return yield* new Migrator.MigrationError({
          kind: "BadState",
          message: "Cannot upgrade V2 preview with unexpected later migrations.",
        });
      }
      const executed: Array<readonly [number, string]> = [];
      if (previewId === 53) {
        const pullRequestFilesViewed = yield* Effect.promise(
          () => import("./Migrations/053_PullRequestFilesViewed.ts"),
        );
        yield* pullRequestFilesViewed.default;
        executed.push([53, "PullRequestFilesViewed"]);
      }
      const autoSettleDisabledAt = yield* Effect.promise(
        () => import("./Migrations/054_ProjectionThreadsAutoSettleDisabledAt.ts"),
      );
      yield* autoSettleDisabledAt.default;
      executed.push([54, "ProjectionThreadsAutoSettleDisabledAt"]);
      // Move the later entry first to avoid a primary-key collision.
      yield* sql`UPDATE effect_sql_migrations SET migration_id = 56 WHERE migration_id = 55 AND name = 'RemoveRedundantProjectionIndexes'`;
      yield* sql`UPDATE effect_sql_migrations SET migration_id = 55 WHERE migration_id = ${previewId} AND name = 'OrchestrationV2'`;
      if (previewId === 53) {
        yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (53, 'PullRequestFilesViewed')`;
      }
      yield* sql`INSERT INTO effect_sql_migrations (migration_id, name) VALUES (54, 'ProjectionThreadsAutoSettleDisabledAt')`;
      return executed;
    }),
  );
});
