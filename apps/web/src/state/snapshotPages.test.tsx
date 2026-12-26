import { RegistryContext } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { describe, expect, it } from "vite-plus/test";

import { act } from "../../test/act";
import { usePaginatedSnapshotPages } from "./snapshotPages";

interface Page {
  readonly next: string | null;
}

type Result = AsyncResult.AsyncResult<Page, Error>;
type Snapshot = ReturnType<typeof usePaginatedSnapshotPages<Page, Error, string>>;
type Input = Parameters<typeof usePaginatedSnapshotPages<Page, Error, string>>[0];

function page(next: string | null, waiting = false): Result {
  return AsyncResult.success({ next }, { waiting });
}

function expired(): Result {
  return AsyncResult.failure(Cause.fail(new Error("expired")));
}

function Probe({ input }: { readonly input: Input }) {
  const snapshot = usePaginatedSnapshotPages(input);
  return <output data-snapshot={snapshot} />;
}

function fixture(entries: ReadonlyArray<readonly [string, number, Result]>) {
  const registry = AtomRegistry.make();
  const atoms = new Map(
    entries.map(
      ([target, generation, result]) => [`${target}:${generation}`, Atom.make(result)] as const,
    ),
  );
  const inputs = new Map<string, Input>();
  let renderer: ReactTestRenderer | undefined;
  const snapshot = () => renderer!.root.findByType("output").props["data-snapshot"] as Snapshot;
  const render = async (target: string) => {
    let input = inputs.get(target);
    if (input === undefined) {
      input = {
        targetKey: target,
        label: "test:snapshot-pages",
        makePageAtom: (_cursor, generation) => {
          const atom = atoms.get(`${target}:${generation}`);
          if (atom === undefined) throw new Error(`Missing page for ${target}:${generation}`);
          return atom;
        },
        getNextCursor: (value) => value.next,
        isExpiredError: (cause) => {
          const error = Cause.squash(cause);
          return error instanceof Error && error.message === "expired";
        },
      };
      inputs.set(target, input);
    }
    const tree = (
      <RegistryContext.Provider value={registry}>
        <Probe input={input} />
      </RegistryContext.Provider>
    );
    await act(() => {
      if (renderer === undefined) renderer = create(tree);
      else renderer.update(tree);
    });
    return snapshot();
  };
  return {
    render,
    snapshot,
    async update(target: string, generation: number, result: Result) {
      const atom = atoms.get(`${target}:${generation}`);
      if (atom === undefined) throw new Error(`Missing page for ${target}:${generation}`);
      await act(() => registry.set(atom, result));
    },
    async [Symbol.asyncDispose]() {
      await act(() => renderer?.unmount());
      registry.dispose();
    },
  };
}

describe("usePaginatedSnapshotPages", () => {
  it("retries consecutive expired responses only once", async () => {
    await using view = fixture([
      ["A", 0, expired()],
      ["A", 1, expired()],
    ]);
    await view.render("A");
    await view.render("A");
    expect(view.snapshot().generation).toBe(1);
    expect(view.snapshot().failed?._tag).toBe("Failure");
  });

  it("keeps the expiry recovery lock while a previous page is refreshing", async () => {
    await using view = fixture([
      ["A", 0, expired()],
      ["A", 1, page(null, true)],
    ]);
    await view.render("A");
    await view.update("A", 1, expired());
    expect(view.snapshot().generation).toBe(1);
  });

  it("starts one fresh first page for a manual refresh", async () => {
    await using view = fixture([
      ["A", 0, page(null)],
      ["A", 1, page(null)],
    ]);
    const initial = await view.render("A");
    await act(() => initial.refresh());
    expect(view.snapshot().generation).toBe(1);
    expect(view.snapshot().values).toEqual([{ next: null }]);
  });

  it("allows an expired target to recover again after a target switch", async () => {
    await using view = fixture([
      ["A", 0, expired()],
      ["A", 1, expired()],
      ["A", 2, page(null)],
      ["B", 1, page(null)],
    ]);
    await view.render("A");
    expect(view.snapshot().generation).toBe(1);
    await view.render("B");
    await view.render("A");
    expect(view.snapshot().generation).toBe(2);
    expect(view.snapshot().failed).toBeNull();
  });

  it("does not resurrect a previous target when its stale page callback runs", async () => {
    await using view = fixture([
      ["A", 0, page("next-a")],
      ["B", 0, page(null)],
    ]);
    const targetA = await view.render("A");
    await view.render("B");
    await act(() => targetA.loadNext());
    expect(view.snapshot().cursors).toEqual([undefined]);
    expect(view.snapshot().values).toEqual([{ next: null }]);
  });
});
