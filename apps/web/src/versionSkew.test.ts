import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const branding = vi.hoisted(() => ({ APP_VERSION: "0.0.34" }));
vi.mock("./branding", () => branding);
import { manualServerUpdateCommand, resolveVersionMismatch } from "./versionSkew";

const MISMATCH_HINT =
  "Version mismatch. Try syncing the client and server to the same T3 Code version.";

describe("versionSkew", () => {
  it("updates only the proven install and safely quotes its paths", () => {
    expect(manualServerUpdateCommand("0.0.45", { kind: "npm-global", prefix: "/opt/node" })).toBe(
      "npm install --global --prefix '/opt/node' t3@0.0.45",
    );
    expect(
      manualServerUpdateCommand("0.0.45", { kind: "npm-global", prefix: "/opt/maria's node" }),
    ).toBe("npm install --global --prefix '/opt/maria'\\''s node' t3@0.0.45");
    expect(
      manualServerUpdateCommand("0.0.45", {
        kind: "t3-launcher",
        launcher: "t3",
        baseDir: "/home/u/.t3",
      }),
    ).toBe("'t3' update --base-dir '/home/u/.t3' 0.0.45");
    expect(
      manualServerUpdateCommand("0.0.45", {
        kind: "t3-launcher",
        launcher: "/opt/maria's bin/t3",
        baseDir: "/data/t3 home",
      }),
    ).toBe("'/opt/maria'\\''s bin/t3' update --base-dir '/data/t3 home' 0.0.45");
  });
  beforeEach(() => {
    branding.APP_VERSION = "0.0.34";
  });

  it("returns a mismatch when the server is behind the client", () => {
    expect(resolveVersionMismatch("0.0.33")).toEqual({
      clientVersion: "0.0.34",
      serverVersion: "0.0.33",
      hint: MISMATCH_HINT,
    });
  });

  it("does not warn when the server is ahead of the client", () => {
    expect(resolveVersionMismatch("0.0.35")).toBeNull();
    expect(resolveVersionMismatch("9.9.9")).toBeNull();
  });

  it("does not warn when a nightly and a stable build share a core version", () => {
    expect(resolveVersionMismatch("0.0.34-nightly.20260818.1124")).toBeNull();

    branding.APP_VERSION = "0.0.34-nightly.20260818.1124";
    expect(resolveVersionMismatch("0.0.34")).toBeNull();
  });

  it.each([
    ["0.0.34-nightly.20260823.1124", "0.0.34-nightly.20260824.1125"],
    ["0.0.34-nightly.20260824.1124", "0.0.34-nightly.20260824.1125"],
    ["0.1.7-custom.20261103104112", "0.1.7-custom.20261103115128"],
  ])(
    "warns when server %s is behind client %s on the same build track",
    (serverVersion, clientVersion) => {
      expect(resolveVersionMismatch(serverVersion, clientVersion)).toEqual({
        clientVersion,
        serverVersion,
        hint: MISMATCH_HINT,
      });
    },
  );

  it.each([
    ["0.1.7-custom.20261103115128", "0.1.7-custom.20261103115128"],
    ["0.1.7-custom.20261103115129", "0.1.7-custom.20261103115128"],
    ["0.0.34-nightly.20260824.1125", "0.0.34-nightly.20260824.1125"],
    ["0.0.34-nightly.20260824.1126", "0.0.34-nightly.20260824.1125"],
    ["0.1.7-custom.20261103115128", "0.1.7"],
    ["0.1.7", "0.1.7-custom.20261103115128"],
    ["0.1.7-custom.20261103115128", "0.1.7-nightly.20261103.1151"],
    ["0.1.7-nightly.20261103.1151", "0.1.7-custom.20261103115128"],
  ])(
    "does not warn when server %s is compatible with client %s",
    (serverVersion, clientVersion) => {
      expect(resolveVersionMismatch(serverVersion, clientVersion)).toBeNull();
    },
  );
});
