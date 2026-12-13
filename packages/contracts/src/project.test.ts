import { assert, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { OrchestrationProjectShell } from "./orchestrationProject.ts";

import { ProjectFaviconPath, ProjectUpdatePayload, ReceivedProjectIcon } from "./project.ts";

const decodeFaviconPath = Schema.decodeUnknownEffect(ProjectFaviconPath);
const decodeProjectUpdatePayload = Schema.decodeUnknownSync(ProjectUpdatePayload);

it.effect("project favicon paths accept only supported image files", () =>
  Effect.gen(function* () {
    assert.strictEqual(yield* decodeFaviconPath("brand/icon.svg"), "brand/icon.svg");
    assert.strictEqual(
      yield* decodeFaviconPath("Resources/AppIcon.icns"),
      "Resources/AppIcon.icns",
    );
    assert.strictEqual((yield* Effect.exit(decodeFaviconPath(".env")))._tag, "Failure");
  }),
);

it.effect("project favicon paths keep edge whitespace in file names", () =>
  Effect.gen(function* () {
    assert.strictEqual(yield* decodeFaviconPath(" logo.png"), " logo.png");
    assert.strictEqual((yield* Effect.exit(decodeFaviconPath("   ")))._tag, "Failure");
    const shell = yield* decodeProjectShell({
      id: "project-1",
      title: "Project",
      workspaceRoot: "/tmp/project",
      defaultModelSelection: null,
      scripts: [],
      faviconPath: " logo.png",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.strictEqual(shell.faviconPath, " logo.png");
  }),
);
const decodeReceivedIcon = Schema.decodeUnknownEffect(ReceivedProjectIcon);
const decodeProjectShell = Schema.decodeUnknownEffect(OrchestrationProjectShell);

it.effect("an icon kind from a newer server shows the default icon", () =>
  Effect.gen(function* () {
    assert.isNull(yield* decodeReceivedIcon({ kind: "image", url: "https://example.com/a.png" }));
    const shell = yield* decodeProjectShell({
      id: "project-1",
      title: "Project",
      workspaceRoot: "/tmp/project",
      defaultModelSelection: null,
      scripts: [],
      projectIcon: { kind: "image", url: "https://example.com/a.png" },
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    });
    assert.isNull(shell.projectIcon);
    const broken = yield* Effect.exit(decodeReceivedIcon({ kind: "emoji" }));
    assert.strictEqual(broken._tag, "Failure");
  }),
);

describe("project quick slot payloads", () => {
  it("preserves order and validates preset colors", () => {
    const input = {
      skillShortcuts: ["$review", "/deploy"],
      skillShortcutColors: { "/deploy": "green" },
    };
    expect(decodeProjectUpdatePayload(input)).toEqual(input);
    expect(decodeProjectUpdatePayload({ skillShortcuts: [], skillShortcutColors: {} })).toEqual({
      skillShortcuts: [],
      skillShortcutColors: {},
    });
    expect(decodeProjectUpdatePayload({ title: "Rename" })).not.toHaveProperty("skillShortcuts");
  });

  it.each([
    { skillShortcuts: ["same", "same"] },
    { skillShortcuts: [" "] },
    { skillShortcuts: ["x".repeat(256)] },
    { skillShortcutColors: { review: "unknown" } },
  ])("rejects invalid quick slot data %j", (input) => {
    expect(() => decodeProjectUpdatePayload(input)).toThrow();
  });
});
