import { create } from "react-test-renderer";
import { describe, expect, it } from "vite-plus/test";

import { act } from "../../../test/act";
import { useProjectSkillShortcutEditing } from "./useProjectSkillShortcutEditing";

type EditingState = ReturnType<typeof useProjectSkillShortcutEditing>;
type EditingProps = Parameters<typeof useProjectSkillShortcutEditing>[0];

function EditingStateView(_props: { readonly value: EditingState }) {
  return null;
}

async function renderBar(overrides: Partial<EditingProps> = {}) {
  const saved: Array<{
    shortcuts: string[];
    colors: EditingProps["colors"];
  }> = [];
  const props: EditingProps = {
    shortcuts: [],
    colors: {},
    saveFailureMessage: "Could not save quick slots.",
    onChange: async (shortcuts, colors) => {
      saved.push({ shortcuts, colors });
    },
    ...overrides,
  };
  function Probe() {
    const editing = useProjectSkillShortcutEditing(props);
    return <EditingStateView value={editing} />;
  }
  const renderer = await act(() => create(<Probe />));
  return {
    saved,
    get editing(): EditingState {
      return renderer.root.findByType(EditingStateView).props.value;
    },
    [Symbol.asyncDispose]: () => act(() => renderer.unmount()),
  };
}

async function enterShortcut(bar: Awaited<ReturnType<typeof renderBar>>, value: string) {
  await act(() => {
    bar.editing.setAdding(true);
    bar.editing.setValue(value);
  });
}

describe("ProjectSkillShortcutBar editing", () => {
  it("saves entered text when focus leaves the input", async () => {
    await using bar = await renderBar();
    await enterShortcut(bar, "  review changes  ");

    await act(() => bar.editing.commit());

    expect(bar.saved).toEqual([{ shortcuts: ["review changes"], colors: {} }]);
    expect(bar.editing.shortcuts).toEqual(["review changes"]);
    expect(bar.editing.adding).toBe(false);
  });

  it("saves once when Enter is followed by losing focus", async () => {
    await using bar = await renderBar();
    await enterShortcut(bar, "review changes");
    const commit = bar.editing.commit;

    await act(() => {
      commit();
      commit();
    });

    expect(bar.saved).toEqual([{ shortcuts: ["review changes"], colors: {} }]);
    expect(bar.editing.shortcuts).toEqual(["review changes"]);
  });

  it("discards text on Escape without saving it on later focus changes", async () => {
    await using bar = await renderBar();
    await enterShortcut(bar, "discard this");

    await act(() => bar.editing.cancel());
    await act(() => bar.editing.commit());

    expect(bar.saved).toEqual([]);
    expect(bar.editing.adding).toBe(false);
    expect(bar.editing.shortcuts).toEqual([]);
  });

  it.each(["   ", "review changes"])(
    "does not save unchanged slots after entering %j",
    async (value) => {
      await using bar = await renderBar({ shortcuts: ["review changes"] });
      await enterShortcut(bar, value);

      await act(() => bar.editing.commit());

      expect(bar.saved).toEqual([]);
      expect(bar.editing.shortcuts).toEqual(["review changes"]);
      expect(bar.editing.adding).toBe(false);
    },
  );

  it("shows a failed blur save and retries the entered text", async () => {
    const saved: string[][] = [];
    await using bar = await renderBar({
      onChange: async (shortcuts) => {
        saved.push(shortcuts);
        if (saved.length === 1) throw new Error("Quick slot save failed");
      },
    });
    await enterShortcut(bar, "review changes");

    await act(() => bar.editing.commit());

    expect(bar.editing.error?.message).toBe("Quick slot save failed");
    expect(bar.editing.shortcuts).toEqual([]);
    const failed = bar.editing.error;
    if (failed === null) throw new Error("The failed edit must be retained for retry");

    await act(() => bar.editing.updateState(() => failed.snapshot));

    expect(saved).toEqual([["review changes"], ["review changes"]]);
    expect(bar.editing.shortcuts).toEqual(["review changes"]);
    expect(bar.editing.error).toBeNull();
  });
});
