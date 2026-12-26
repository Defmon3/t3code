import { describe, expect, it } from "vite-plus/test";

import type { ContextMenuItem } from "@t3tools/contracts/ipc";

import {
  buildSidebarThreadMenuItems,
  buildThreadActionMenuItems,
  type ThreadActionMenuState,
} from "./threadActionMenu.logic";

const baseState: ThreadActionMenuState = {
  canOperate: true,
  branch: null,
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
    workItemLinking: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
};

describe("buildThreadActionMenuItems", () => {
  it.each([false, true])(
    "disables both lifecycle directions without permission (reversed: %s)",
    (reversed) => {
      const items = buildThreadActionMenuItems({
        ...baseState,
        canOperate: false,
        isPinned: reversed,
        isSettled: reversed,
        isSnoozed: reversed,
      });
      const expected = reversed
        ? [
            "unpin",
            "unsettle",
            "unsnooze",
            "rename",
            "regenerate-title",
            "link-work-item",
            "auto-settle",
            "archive",
            "delete",
          ]
        : [
            "pin",
            "settle",
            "snooze",
            "rename",
            "regenerate-title",
            "link-work-item",
            "auto-settle",
            "archive",
            "delete",
          ];
      expect(items.filter((item) => item.disabled).map((item) => item.id)).toEqual(expected);
      expect(
        items.find((item) => item.id === "snooze")?.children?.every((child) => child.disabled) ??
          true,
      ).toBe(true);
    },
  );

  it("offers issue or PR linking only where the environment and surface support it", () => {
    expect(
      buildThreadActionMenuItems(baseState).find((item) => item.id === "link-work-item"),
    ).toMatchObject({ label: "Link issue or PR…", icon: "link" });
    expect(
      buildThreadActionMenuItems({
        ...baseState,
        supports: { ...baseState.supports, workItemLinking: false },
      }).map((item) => item.id),
    ).not.toContain("link-work-item");
  });

  it("disables archive, moving and turning into a project while the thread is running", () => {
    const items = buildThreadActionMenuItems({
      ...baseState,
      isRunning: true,
      canTurnIntoProject: true,
      canContinueElsewhere: true,
    });
    expect(items.find((item) => item.id === "archive")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "turn-into-project")?.disabled).toBe(true);
    expect(items.find((item) => item.id === "continue-elsewhere")?.disabled).toBe(true);
  });
});

describe("buildSidebarThreadMenuItems", () => {
  it.each([null, "main"])(
    "keeps draft creation, sharing, copying and triage open to read-only clients (branch: %s)",
    (branch) => {
      const items = buildSidebarThreadMenuItems({
        ...baseState,
        canOperate: false,
        canTriage: true,
        grouped: false,
        branch,
        canShareWithGuest: true,
        canContinueElsewhere: true,
        canMoveWorkspace: true,
        confirmsDelete: true,
      });
      const disabled = (list: ReadonlyArray<ContextMenuItem>): string[] =>
        list.flatMap((item) => [
          ...(item.disabled ? [item.id] : []),
          ...disabled(item.children ?? []),
        ]);
      expect(disabled(items)).toEqual([
        "pin",
        "rename",
        "regenerate-title",
        "organize",
        "group",
        "move-workspace",
        "continue-elsewhere",
        "archive",
        "delete",
      ]);
      expect(items.find((item) => item.id === "new-thread-on-branch")).toEqual(
        branch ? expect.objectContaining({ label: `New thread on ${branch}` }) : undefined,
      );
    },
  );
});
