import { SourceControlProviderKind } from "@t3tools/contracts/sourceControl";
import { type VcsError, VcsProcessSpawnError } from "@t3tools/contracts/vcs";
import { assert, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as ConfigProvider from "effect/ConfigProvider";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import { providerAuth } from "@t3tools/source-control-core/server/discovery";
import {
  fakeDiscovery,
  fakeSourceControlProvider,
} from "@t3tools/source-control-testing/fakeSourceControlDriver";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as TestSourceControlHost from "@t3tools/source-control-testing/TestSourceControlHost";
import * as FeatureFlags from "@t3tools/shared/FeatureFlags";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { SpawnExecutableResolution } from "@t3tools/shared/shell";

import * as ServerSettings from "../serverSettings.ts";
import * as ServerConfig from "../config.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";
import * as ForgejoCli from "@t3tools/source-control-forgejo/server/ForgejoCli";
import * as ForgejoPullRequestProvider from "@t3tools/source-control-forgejo/server/ForgejoPullRequestProvider";
import * as ForgejoSourceControlProvider from "@t3tools/source-control-forgejo/server/ForgejoSourceControlProvider";
import * as SourceControlDiscovery from "./SourceControlDiscovery.ts";
import * as SourceControlProviderRegistry from "./SourceControlProviderRegistry.ts";
import * as SourceControlBuiltInDrivers from "./builtInDrivers.ts";
import type * as SourceControlHost from "@t3tools/source-control-core/server/SourceControlHost";
import * as SourceControlRateLimit from "@t3tools/source-control-core/server/SourceControlRateLimit";

const processOutput = TestSourceControlHost.processOutput;

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const fixtureToken = "forge-probe-token";
const forgejoKeys = FileSystem.makeNoop({
  exists: () => Effect.succeed(true),
  readFileString: () =>
    Effect.succeed(
      encodeJson({ hosts: { "forgejo.test": { type: "Application", token: fixtureToken } } }),
    ),
});

it.effect("reads Forgejo details and keeps review summaries out of GETs", () => {
  const methods: string[] = [];
  const fetchReview = async (
    ...[input, init]: Parameters<Context.Service.Shape<typeof FetchHttpClient.Fetch>>
  ) => {
    const request = new Request(input instanceof Request ? input.url : String(input), {
      ...(init?.method === undefined ? {} : { method: init.method }),
      ...(init?.headers === undefined ? {} : { headers: init.headers }),
      ...(init?.body === undefined ? {} : { body: init.body }),
    });
    methods.push(request.method);
    if (request.method === "GET") {
      if (request.url === "https://forgejo.test/api/v1/user") {
        return new Response(encodeJson({ login: "maria" }));
      }
      if (request.url === "https://forgejo.test/api/v1/repos/maria/project") {
        return new Response(encodeJson({ full_name: "maria/project" }));
      }
      if (request.url === "https://forgejo.test/api/v1/repos/maria/project/branches/main") {
        return new Response(encodeJson({ enable_status_check: false }));
      }
      if (request.url.startsWith("https://forgejo.test/api/v1/repos/maria/project/statuses/")) {
        return new Response("[]");
      }
      if (
        request.url.startsWith(
          "https://forgejo.test/api/v1/repos/maria/project/issues/42/timeline?",
        )
      ) {
        return new Response("[]");
      }
      assert.strictEqual(request.url, "https://forgejo.test/api/v1/repos/maria/project/pulls/42");
      return new Response(
        encodeJson({
          number: 42,
          title: "Review target",
          body: "",
          html_url: "https://forgejo.test/maria/project/pulls/42",
          user: { login: "maria" },
          state: "open",
          merged: false,
          head: { ref: "feature", sha: "head", repo: null },
          base: { ref: "main", sha: "base", repo: null },
          created_at: "2026-09-13T00:00:00Z",
          updated_at: "2026-09-13T00:00:00Z",
          closed_at: null,
          merged_at: null,
          labels: [],
        }),
      );
    }
    assert.strictEqual(request.method, "POST");
    assert.strictEqual(
      request.url,
      "https://forgejo.test/api/v1/repos/maria/project/pulls/42/reviews",
    );
    assert.deepStrictEqual(JSON.parse(await request.text()), {
      event: "COMMENT",
      body: "Review summary",
      commit_id: "head",
      comments: [],
    });
    return new Response('{"id":1}', { status: 200 });
  };
  return Effect.gen(function* () {
    const cli = yield* ForgejoCli.make;
    const provider = yield* ForgejoPullRequestProvider.make.pipe(
      Effect.provideService(ForgejoCli.ForgejoCli, cli),
    );
    const detail = yield* provider.getChangeRequest({
      cwd: "/repo",
      repository: "maria/project",
      host: "forgejo.test",
      number: 42,
    });
    assert.deepStrictEqual(detail.linkedIssues, []);
    assert.strictEqual(detail.autoMergeEnabled, false);
    yield* provider.submitReview({
      cwd: "/repo",
      repository: "maria/project",
      host: "forgejo.test",
      number: 42,
      verdict: "comment",
      body: "Review summary",
      comments: [],
    });
    assert.deepStrictEqual(methods, ["GET", "GET", "GET", "GET", "GET", "GET", "GET", "POST"]);
  }).pipe(
    Effect.provideService(
      FetchHttpClient.Fetch,
      Object.assign(fetchReview, { preconnect: () => undefined }),
    ),
    Effect.provide(FetchHttpClient.layer),
    Effect.provideService(FileSystem.FileSystem, forgejoKeys),
    Effect.provide(
      TestSourceControlHost.layer({
        process: {
          run: (input) => {
            if (input.command === "git") {
              assert.deepStrictEqual(input.args, ["remote", "-v"]);
              return Effect.succeed(
                processOutput("origin\thttps://forgejo.test/maria/project.git (fetch)"),
              );
            }
            assert.strictEqual(input.command, "fj");
            assert.deepStrictEqual(input.args, ["--host", "https://forgejo.test", "whoami"]);
            return Effect.succeed(processOutput(""));
          },
        },
      }),
    ),
  );
});

it.effect("probes provider authentication without exposing token details", () => {
  const runProbe = (
    input: Pick<
      SourceControlHost.SourceControlProcessInput,
      "operation" | "command" | "args" | "cwd"
    >,
  ) => {
    if (input.command === "az" && input.args.join(" ") === "version --output yaml") {
      return Effect.succeed(processOutput("azure-cli: test\n"));
    }
    if (input.args[0] === "--version" || (input.command === "gt" && input.args[0] === "version")) {
      return Effect.succeed(processOutput(`${input.command} version test\n`));
    }
    if (input.command === "gh" && input.args.join(" ") === "auth status --json hosts") {
      return Effect.succeed(
        processOutput(
          encodeJson({
            hosts: {
              "github.com": [
                {
                  state: "success",
                  active: true,
                  host: "github.com",
                  login: "octocat",
                  tokenSource: "keyring",
                  token: fixtureToken,
                  gitProtocol: "ssh",
                },
              ],
            },
          }),
        ),
      );
    }
    if (input.command === "glab" && input.args.join(" ") === "auth status") {
      return Effect.succeed(processOutput("gitlab.com\nLogged in to gitlab.com as gitlab-user\n"));
    }
    if (input.command === "origin" && input.args.join(" ") === "auth status --json") {
      return Effect.succeed(processOutput(encodeJson({ authenticated: false, tokenValid: false })));
    }
    if (
      input.command === "gt" &&
      input.args.join(" ") === "auth status --verify --json host,user,active,verified,error"
    ) {
      return Effect.succeed(
        processOutput(
          encodeJson([
            {
              host: "https://forgejo.example.com",
              user: "forgejo-user",
              active: true,
              verified: true,
            },
          ]),
        ),
      );
    }
    if (
      input.command === "az" &&
      input.args.join(" ") === "account show --query user.name -o tsv"
    ) {
      return Effect.succeed(processOutput("azure-user@example.com\n"));
    }
    if (input.command === "cafe" && input.args.slice(0, 3).join(" ") === "auth http credential") {
      return Effect.succeed(processOutput("password=" + fixtureToken + "\n"));
    }
    if (input.command === "cafe" && input.args.slice(-3).join(" ") === "auth status --json") {
      return Effect.succeed(
        processOutput(
          encodeJson({ schemaVersion: 1, data: { host: "git.cafe", username: "cafe-user" } }),
        ),
      );
    }
    return Effect.fail(
      new VcsProcessSpawnError({
        operation: input.operation,
        command: input.command,
        cwd: input.cwd,
        cause: new Error(`${input.command} not found`),
      }),
    );
  };
  const layerTest = SourceControlDiscovery.layer.pipe(
    Layer.provide(SourceControlProviderRegistry.layer),
    Layer.provide(
      Layer.effect(
        SourceControlBuiltInDrivers.SourceControlDrivers,
        SourceControlBuiltInDrivers.make,
      ),
    ),
    Layer.provideMerge(VcsDriverRegistry.layer),
    Layer.provideMerge(
      Layer.succeed(VcsProcess.VcsProcess, VcsProcess.VcsProcess.of({ run: runProbe })),
    ),
    Layer.provideMerge(TestSourceControlHost.layer({ process: { run: runProbe } })),
    Layer.provideMerge(ServerSettings.ServerSettingsService.layerTest()),
    Layer.provideMerge(SourceControlRateLimit.layer),
    Layer.provideMerge(FeatureFlags.layerTest()),
    Layer.provideMerge(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-source-control-auth-discovery-" }),
    ),
    Layer.provideMerge(
      Layer.effect(
        HostProcess.HomeDirectory,
        Effect.flatMap(FileSystem.FileSystem, (fileSystem) =>
          fileSystem.makeTempDirectoryScoped({ prefix: "t3-forge-probe-home-" }),
        ).pipe(Effect.orDie),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(HostProcess.Environment, {}),
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: {} })),
        Layer.succeed(
          HttpClient.HttpClient,
          HttpClient.make((request) => Effect.die("Unexpected provider request: " + request.url)),
        ),
      ),
    ),
    Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
  );

  return Effect.gen(function* () {
    const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
    const result = yield* discovery.discover;

    assert.deepStrictEqual(
      result.sourceControlProviders
        .filter((item) => item.kind !== "tanstack-source" && item.kind !== "bitbucket-data-center")
        .map((item) => ({
          kind: item.kind,
          auth: item.auth.status,
          account: item.auth.account,
          detail: item.auth.detail,
        })),
      [
        {
          kind: SourceControlProviderKind.make("github"),
          auth: "authenticated",
          account: Option.some("octocat"),
          detail: Option.none(),
        },
        {
          kind: SourceControlProviderKind.make("cursor-origin"),
          auth: "unauthenticated",
          account: Option.none(),
          detail: Option.some("Run `origin auth login` to sign in to Cursor Origin."),
        },
        {
          kind: SourceControlProviderKind.make("gitlab"),
          auth: "authenticated",
          account: Option.some("gitlab-user"),
          detail: Option.none(),
        },
        {
          kind: SourceControlProviderKind.make("gitcafe"),
          auth: "authenticated",
          account: Option.some("cafe-user"),
          detail: Option.none(),
        },
        {
          kind: SourceControlProviderKind.make("forgejo"),
          auth: "authenticated",
          account: Option.some("forgejo-user"),
          detail: Option.none(),
        },
        {
          kind: SourceControlProviderKind.make("bitbucket"),
          auth: "unauthenticated",
          account: Option.none(),
          detail: Option.some(
            "Add a Bitbucket token in Settings → Source control & issues, or set the T3CODE_BITBUCKET_* environment variables on the server.",
          ),
        },
        {
          kind: SourceControlProviderKind.make("azure-devops"),
          auth: "authenticated",
          account: Option.some("azure-user@example.com"),
          detail: Option.none(),
        },
      ],
    );
    assert.notInclude(encodeJson(result), fixtureToken);
  }).pipe(Effect.provide(layerTest), Effect.provideService(SpawnExecutableResolution, onPath));
});

it.effect(
  "checks out fj pull refs and preserves existing branches and dirty files until forced",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const git = yield* VcsProcess.VcsProcess;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: "t3-fj-checkout-" });
      const source = path.join(root, "source");
      const cwd = path.join(root, "checkout");
      yield* fs.makeDirectory(source);
      for (const args of [
        ["init", "-b", "main"],
        ["config", "core.autocrlf", "false"],
        ["config", "user.name", "Test"],
        ["config", "user.email", "test@example.com"],
      ])
        yield* git.run({ operation: "test.setup", command: "git", cwd: source, args });
      yield* fs.writeFileString(path.join(source, "base.txt"), "base\n");
      for (const args of [
        ["add", "base.txt"],
        ["commit", "-m", "base"],
      ])
        yield* git.run({ operation: "test.setup", command: "git", cwd: source, args });
      const base = (yield* git.run({
        operation: "test.setup",
        command: "git",
        cwd: source,
        args: ["rev-parse", "HEAD"],
      })).stdout.trim();
      yield* git.run({
        operation: "test.setup",
        command: "git",
        cwd: root,
        args: ["clone", "-c", "core.autocrlf=false", source, cwd],
      });
      yield* fs.writeFileString(path.join(source, "feature.txt"), "pull request change\n");
      for (const args of [
        ["add", "feature.txt"],
        ["commit", "-m", "feature"],
        ["update-ref", "refs/pull/42/head", "HEAD"],
      ])
        yield* git.run({ operation: "test.setup", command: "git", cwd: source, args });
      const head = (yield* git.run({
        operation: "test.setup",
        command: "git",
        cwd: source,
        args: ["rev-parse", "HEAD"],
      })).stdout.trim();
      yield* git.run({
        operation: "test.setup",
        command: "git",
        cwd,
        args: ["remote", "set-url", "origin", "https://forgejo.test/reviewer/project.git"],
      });
      const fetched: string[] = [];
      const sshUrl = "git@forgejo.test:reviewer/project.git";
      const provider = yield* Effect.gen(function* () {
        const cli = yield* ForgejoCli.make.pipe(
          Effect.provideService(FileSystem.FileSystem, forgejoKeys),
        );
        return yield* ForgejoSourceControlProvider.make.pipe(
          Effect.provideService(ForgejoCli.ForgejoCli, cli),
        );
      }).pipe(
        Effect.provide(
          TestSourceControlHost.layer({
            process: {
              run: (input) => {
                if (input.command === "fj") {
                  assert.deepStrictEqual(input.args, ["--host", "https://forgejo.test", "whoami"]);
                  return Effect.succeed(processOutput(""));
                }
                assert.strictEqual(input.command, "git");
                if (input.args[0] !== "fetch") return git.run(input);
                const url = input.args[2];
                assert.isDefined(url);
                fetched.push(url);
                return git.run({
                  ...input,
                  args: input.args.map((arg) => (arg === sshUrl ? source : arg)),
                });
              },
            },
          }),
        ),
        Effect.provideService(
          HttpClient.HttpClient,
          HttpClient.make((request) => {
            const repository = "https://forgejo.test/api/v1/repos/reviewer/project";
            assert.strictEqual(request.method, "GET");
            assert.include([repository, repository + "/pulls/42"], request.url);
            const body =
              request.url === repository
                ? {
                    full_name: "reviewer/project",
                    clone_url: source,
                    ssh_url: sshUrl,
                    default_branch: "main",
                  }
                : {
                    number: 42,
                    title: "Checkout",
                    html_url: "https://forgejo.test/reviewer/project/pulls/42",
                    state: "open",
                    merged: false,
                    base: { ref: "main", sha: base, repo: null },
                    head: { ref: "feature", sha: head, repo: null },
                  };
            return Effect.succeed(
              HttpClientResponse.fromWeb(request, new Response(encodeJson(body))),
            );
          }),
        ),
      );
      yield* provider.checkoutChangeRequest({
        cwd,
        reference: "https://forgejo.test/reviewer/project/pulls/42",
      });
      assert.strictEqual(
        (yield* git.run({
          operation: "test.verify",
          command: "git",
          cwd,
          args: ["branch", "--show-current"],
        })).stdout.trim(),
        "pulls/42",
      );
      assert.strictEqual(
        (yield* git.run({
          operation: "test.verify",
          command: "git",
          cwd,
          args: ["rev-parse", "HEAD"],
        })).stdout.trim(),
        head,
      );
      assert.strictEqual(
        yield* fs.readFileString(path.join(cwd, "feature.txt")),
        "pull request change\n",
      );
      for (const args of [
        ["checkout", "main"],
        ["branch", "-f", "pulls/42", "main"],
      ])
        yield* git.run({ operation: "test.setup", command: "git", cwd, args });
      yield* fs.writeFileString(path.join(cwd, "base.txt"), "uncommitted work\n");
      yield* provider.checkoutChangeRequest({ cwd, reference: "42" });
      assert.strictEqual(
        (yield* git.run({
          operation: "test.verify",
          command: "git",
          cwd,
          args: ["rev-parse", "HEAD"],
        })).stdout.trim(),
        base,
      );
      assert.strictEqual(yield* fs.exists(path.join(cwd, "feature.txt")), false);
      yield* provider.checkoutChangeRequest({
        cwd,
        reference: "42",
        force: true,
        context: {
          provider: {
            kind: SourceControlProviderKind.make("forgejo"),
            name: "Forgejo",
            baseUrl: "https://forgejo.test",
          },
          remoteName: "origin",
          remoteUrl: sshUrl,
        },
      });
      assert.strictEqual(
        (yield* git.run({
          operation: "test.verify",
          command: "git",
          cwd,
          args: ["rev-parse", "HEAD"],
        })).stdout.trim(),
        head,
      );
      assert.strictEqual(
        yield* fs.readFileString(path.join(cwd, "base.txt")),
        "uncommitted work\n",
      );
      assert.strictEqual(
        yield* fs.readFileString(path.join(cwd, "feature.txt")),
        "pull request change\n",
      );
      assert.deepStrictEqual(fetched, [source, source, sshUrl]);
    }).pipe(
      Effect.scoped,
      Effect.provide(VcsProcess.layer.pipe(Layer.provideMerge(NodeServices.layer))),
    ),
);

const kind = SourceControlProviderKind.make;

// Serves both the host's runs and the server's own VCS probes, whose inputs share these fields.
const run = (
  input: Pick<
    SourceControlHost.SourceControlProcessInput,
    "operation" | "command" | "args" | "cwd"
  >,
): Effect.Effect<SourceControlHost.SourceControlProcessOutput, VcsError> => {
  if (input.args[0] === "--version") {
    return input.command === "missing-cli"
      ? Effect.fail(
          new VcsProcessSpawnError({
            operation: input.operation,
            command: input.command,
            cwd: input.cwd,
            cause: new Error(`${input.command} not found`),
          }),
        )
      : Effect.succeed(TestSourceControlHost.processOutput(`${input.command} version test\n`));
  }
  return Effect.succeed(
    TestSourceControlHost.processOutput(`signed in as ${input.command}-user\n`),
  );
};

const cliDiscovery = (name: string, executable = `${name}-cli`) => ({
  type: "cli" as const,
  kind: kind(name),
  label: name,
  installHint: `Install ${name}.`,
  executable,
  versionArgs: ["--version"],
  authArgs: ["auth", "status"],
  parseAuth: ({ stdout }: { readonly stdout: string }) =>
    providerAuth({ status: "authenticated", account: /as (\S+)/.exec(stdout)?.[1] }),
});

const defaultDiscoveries = [
  cliDiscovery("alpha"),
  cliDiscovery("beta", "missing-cli"),
  fakeDiscovery("gamma", {
    probeAuth: Effect.succeed(providerAuth({ status: "authenticated", account: "api-user" })),
  }),
];

const onPath = (command: string) => `/usr/local/bin/${command}`;

const layerDiscovery = Layer.effect(
  SourceControlProviderRegistry.SourceControlProviderRegistry,
  SourceControlProviderRegistry.makeWithProviders(
    defaultDiscoveries.map((discovery) => ({
      kind: discovery.kind,
      provider: fakeSourceControlProvider(discovery.kind),
      discovery,
    })),
  ),
).pipe(
  Layer.provideMerge(TestSourceControlHost.layer({ process: { run } })),
  Layer.provideMerge(ServerSettings.ServerSettingsService.layerTest()),
  Layer.provideMerge(VcsDriverRegistry.layer),
  Layer.provideMerge(Layer.succeed(VcsProcess.VcsProcess, VcsProcess.VcsProcess.of({ run }))),
  Layer.provideMerge(
    ServerConfig.layerTest(process.cwd(), { prefix: "t3-source-control-discovery-" }),
  ),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

it.effect("reports every hosting integration in registry order with its sign-in", () =>
  Effect.gen(function* () {
    const discovery = yield* SourceControlDiscovery.SourceControlDiscovery;
    const result = yield* discovery.discover;

    assert.deepStrictEqual(
      result.sourceControlProviders.map((item) => ({
        kind: item.kind,
        status: item.status,
        version: item.version,
        auth: item.auth.status,
        account: item.auth.account,
      })),
      [
        {
          kind: kind("alpha"),
          status: "available",
          version: Option.some("alpha-cli version test"),
          auth: "authenticated",
          account: Option.some("alpha-cli-user"),
        },
        {
          kind: kind("beta"),
          status: "missing",
          version: Option.none(),
          auth: "unknown",
          account: Option.none(),
        },
        {
          kind: kind("gamma"),
          status: "available",
          version: Option.none(),
          auth: "authenticated",
          account: Option.some("api-user"),
        },
      ],
    );
    assert.deepStrictEqual(
      result.versionControlSystems.map((item) => [item.kind, item.status]),
      [
        ["git", "available"],
        ["jj", "available"],
      ],
    );
  }).pipe(
    Effect.provide(SourceControlDiscovery.layer.pipe(Layer.provide(layerDiscovery))),
    Effect.provideService(SpawnExecutableResolution, onPath),
  ),
);
