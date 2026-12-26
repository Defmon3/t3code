import * as NodeAssert from "node:assert/strict";
import { describe, it } from "vite-plus/test";

import {
  buildCodexAdditionalContext,
  buildCodexProjectContext,
  CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
} from "./CodexDeveloperInstructions.ts";

describe("buildCodexAdditionalContext", () => {
  it("keeps every entry within Codex's per-entry cap with browser and device tools", () => {
    const context = buildCodexAdditionalContext(
      { model: "custom-model", modelName: "Custom 🦊 Model", reasoningEffort: "xhigh" },
      { browser: true, device: true },
    );

    for (const [key, entry] of Object.entries(context)) {
      // Codex counts ceil(UTF-8 bytes / 4) tokens, excluding keys and wrappers.
      const bytes = Buffer.byteLength(entry.value, "utf8");
      const limit = CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES;
      NodeAssert.ok(
        bytes <= limit,
        `${key}: ${bytes} UTF-8 bytes exceeds Codex's ${limit}-byte per-entry cap by ${bytes - limit} bytes; split the instructions into separate entries to avoid silent truncation`,
      );
    }
  });
});
describe("buildCodexProjectContext", () => {
  it("splits a long project prompt into ordered entries under Codex's per-entry cap", () => {
    const text = "Project rule 🦊.\n".repeat(600);
    const context = buildCodexProjectContext(text);
    const keys = Object.keys(context);

    NodeAssert.deepEqual(keys, ["t3_project_01", "t3_project_02", "t3_project_03"]);
    NodeAssert.equal(keys.map((key) => context[key]!.value).join(""), text);
    for (const entry of Object.values(context)) {
      NodeAssert.equal(entry.kind, "application");
      NodeAssert.ok(
        Buffer.byteLength(entry.value, "utf8") <= CODEX_ADDITIONAL_CONTEXT_VALUE_MAX_BYTES,
      );
    }
  });

  it("keeps a short project prompt in one entry", () => {
    NodeAssert.deepEqual(buildCodexProjectContext("Use tabs."), {
      t3_project_01: { kind: "application", value: "Use tabs." },
    });
  });
});
