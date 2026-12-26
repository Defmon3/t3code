import type { ProjectSkillShortcutColors } from "@t3tools/contracts/project";
import { useEffect, useRef, useState } from "react";

import {
  addProjectSkillShortcut,
  applyProjectSkillShortcutLocalChange,
  createProjectSkillShortcutSyncState,
  reconcileProjectSkillShortcutProjection,
  rejectProjectSkillShortcutLocalChange,
  type ProjectSkillShortcutSnapshot,
} from "./ProjectSkillShortcutBar.logic";

function shortcutsEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((shortcut, index) => shortcut === right[index]);
}

function shortcutColorsEqual(
  left: ProjectSkillShortcutColors,
  right: ProjectSkillShortcutColors,
): boolean {
  const leftEntries = Object.entries(left);
  return (
    leftEntries.length === Object.keys(right).length &&
    leftEntries.every(([shortcut, color]) => right[shortcut] === color)
  );
}

export function useProjectSkillShortcutEditing(props: {
  readonly shortcuts: readonly string[];
  readonly colors: ProjectSkillShortcutColors;
  readonly onChange: (shortcuts: string[], colors: ProjectSkillShortcutColors) => Promise<void>;
  readonly saveFailureMessage: string;
}) {
  const [shortcuts, setShortcuts] = useState(() => [...props.shortcuts]);
  const [colors, setColors] = useState<ProjectSkillShortcutColors>(() => ({ ...props.colors }));
  const shortcutsRef = useRef(shortcuts);
  const colorsRef = useRef(colors);
  const syncRef = useRef(
    createProjectSkillShortcutSyncState({ shortcuts: props.shortcuts, colors: props.colors }),
  );
  const projectionRef = useRef({ shortcuts: props.shortcuts, colors: props.colors });
  const [error, setError] = useState<{
    message: string;
    snapshot: ProjectSkillShortcutSnapshot;
  } | null>(null);
  const [adding, setAdding] = useState(false);
  const [value, setValue] = useState("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reconciles server projection updates with edits still awaiting persistence.
  useEffect(() => {
    projectionRef.current = { shortcuts: props.shortcuts, colors: props.colors };
    const next = reconcileProjectSkillShortcutProjection(syncRef.current, {
      shortcuts: [...props.shortcuts],
      colors: { ...props.colors },
    });
    syncRef.current = next;
    if (
      shortcutsEqual(shortcutsRef.current, next.current.shortcuts) &&
      shortcutColorsEqual(colorsRef.current, next.current.colors)
    ) {
      return;
    }
    const nextShortcuts = next.current.shortcuts;
    const nextColors = next.current.colors;
    shortcutsRef.current = nextShortcuts;
    colorsRef.current = nextColors;
    setShortcuts(nextShortcuts);
    setColors(nextColors);
  }, [props.colors, props.shortcuts]);
  const updateState = (
    update: (current: { shortcuts: string[]; colors: ProjectSkillShortcutColors }) => {
      shortcuts: string[];
      colors: ProjectSkillShortcutColors;
    },
  ) => {
    const current = { shortcuts: shortcutsRef.current, colors: colorsRef.current };
    const next = update(current);
    if (
      shortcutsEqual(current.shortcuts, next.shortcuts) &&
      shortcutColorsEqual(current.colors, next.colors)
    ) {
      return;
    }
    shortcutsRef.current = next.shortcuts;
    colorsRef.current = next.colors;
    syncRef.current = applyProjectSkillShortcutLocalChange(syncRef.current, next);
    setShortcuts(next.shortcuts);
    setColors(next.colors);
    setError(null);
    void props.onChange(next.shortcuts, next.colors).catch((cause: unknown) => {
      setError({
        message: cause instanceof Error ? cause.message : props.saveFailureMessage,
        snapshot: next,
      });
      const reverted = rejectProjectSkillShortcutLocalChange(
        syncRef.current,
        next,
        projectionRef.current,
      );
      syncRef.current = reverted;
      shortcutsRef.current = reverted.current.shortcuts;
      colorsRef.current = reverted.current.colors;
      setShortcuts(reverted.current.shortcuts);
      setColors(reverted.current.colors);
    });
  };
  const commit = () => {
    updateState((current) => ({
      ...current,
      shortcuts: addProjectSkillShortcut(current.shortcuts, value),
    }));
    setValue("");
    setAdding(false);
  };
  const cancel = () => {
    setValue("");
    setAdding(false);
  };
  return {
    shortcuts,
    colors,
    error,
    adding,
    value,
    setAdding,
    setValue,
    updateState,
    commit,
    cancel,
  };
}
