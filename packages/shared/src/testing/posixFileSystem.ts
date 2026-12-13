import * as NodePath from "@effect/platform-node/NodePath";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as HostProcess from "../HostProcess.ts";

const fileSystem = Layer.effect(
  FileSystem.FileSystem,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const directory = yield* path.fromFileUrl(new URL("../../../../tmp/", import.meta.url));
    yield* fs.makeDirectory(directory, { recursive: true });
    const toPosix = (value: string) =>
      HostProcess.Platform.defaultValue() === "win32"
        ? value.replaceAll("\\", "/").replace(/^[A-Za-z]:/, "")
        : value;
    const modes = new Map<string, number>();
    return FileSystem.FileSystem.of({
      ...fs,
      makeTempDirectoryScoped: (options) =>
        fs
          .makeTempDirectoryScoped({
            ...options,
            directory,
            prefix: `tmp_${options?.prefix ?? "posix-"}`,
          })
          .pipe(Effect.map(toPosix)),
      readLink: (target) => fs.readLink(target).pipe(Effect.map(toPosix)),
      realPath: (target) => fs.realPath(target).pipe(Effect.map(toPosix)),
      stat: (target) =>
        Effect.gen(function* () {
          const info = yield* fs.stat(target);
          const canonical = toPosix(yield* fs.realPath(target));
          return { ...info, mode: modes.get(canonical) ?? info.mode };
        }),
      writeFileString: (target, contents, options) =>
        fs.writeFileString(target, contents, options).pipe(
          Effect.tap(() =>
            fs.realPath(target).pipe(
              Effect.tap((canonical) =>
                Effect.sync(() => {
                  const key = toPosix(canonical);
                  modes.set(key, modes.get(key) ?? options?.mode ?? 0o666);
                }),
              ),
            ),
          ),
        ),
      chmod: (target, mode) =>
        fs
          .chmod(target, mode)
          .pipe(
            Effect.tap(() =>
              fs
                .realPath(target)
                .pipe(
                  Effect.tap((canonical) => Effect.sync(() => modes.set(toPosix(canonical), mode))),
                ),
            ),
          ),
      rename: (from, to) =>
        fs.rename(from, to).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              const mode = modes.get(toPosix(from));
              if (mode !== undefined) modes.set(toPosix(to), mode);
              modes.delete(toPosix(from));
            }),
          ),
        ),
      link: (from, to) =>
        fs.link(from, to).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              const mode = modes.get(toPosix(from));
              if (mode !== undefined) modes.set(toPosix(to), mode);
            }),
          ),
        ),
      remove: (target, options) =>
        fs.remove(target, options).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              const key = toPosix(target);
              for (const tracked of modes.keys()) {
                if (tracked === key || tracked.startsWith(`${key}/`)) modes.delete(tracked);
              }
            }),
          ),
        ),
    });
  }),
).pipe(Layer.provide(NodeServices.layer));

// why: Windows fixtures need POSIX paths and permission bits even though NTFS ignores executable modes.
export const layer =
  HostProcess.Platform.defaultValue() === "win32"
    ? Layer.mergeAll(NodeServices.layer, NodePath.layerPosix, fileSystem)
    : NodeServices.layer;
