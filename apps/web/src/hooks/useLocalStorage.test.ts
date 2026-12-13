import * as Schema from "effect/Schema";
import { createElement } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { act } from "../../test/act";
import { useLocalStorage } from "./useLocalStorage";

let renderer: ReactTestRenderer | undefined;

afterEach(async () => {
  await act(() => renderer?.unmount());
  vi.unstubAllGlobals();
});

function UnresolvedStorage() {
  const [value, setValue] = useLocalStorage(null, "initial", Schema.String);
  return createElement("button", { onClick: () => setValue("updated") }, value);
}

describe("local storage errors", () => {
  it("does not access or subscribe to storage without a resolved key", async () => {
    vi.stubGlobal("window", {
      get localStorage() {
        throw new Error("An unresolved key must not access storage");
      },
      addEventListener() {
        throw new Error("An unresolved key must not subscribe to storage");
      },
    });
    await act(() => {
      renderer = create(createElement(UnresolvedStorage));
    });
    const button = renderer!.root.findByType("button");
    expect(button.children).toEqual(["initial"]);
    await act(() => button.props.onClick());
    expect(button.children).toEqual(["initial"]);
  });
});
