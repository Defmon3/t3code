import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { AssetResource } from "@t3tools/contracts/assets";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

import { act, render } from "../../../test/render";
import { PullRequestMarkdown, PullRequestMarkdownContext } from "./PullRequestMarkdown";

const requested = vi.hoisted(() => [] as Array<AssetResource | null>);
vi.mock(import("~/assets/assetUrls"), async (original) => ({
  ...(await original()),
  useAssetUrlState: (_environmentId, resource) => {
    requested.push(resource);
    return { _tag: "Loading" };
  },
}));

function setup() {
  requested.length = 0;
}

async function renderBody(
  host: string,
  options: {
    lineBreaks?: boolean;
    repository?: string;
    text?: string;
    onOpenUrl?: (url: string) => boolean;
  } = {},
) {
  const { repository = null, text = "first line\nsecond line", onOpenUrl, ...props } = options;
  const context = {
    extensions: {},
    lineBreaks: sourceControlClients.get(host).hardLineBreaks ?? false,
    threadRef: null,
    repository,
    ...(onOpenUrl ? { onOpenUrl } : {}),
  };
  return render(
    <PullRequestMarkdownContext value={context}>
      <PullRequestMarkdown
        text={text}
        cwd="/repo"
        environmentId={EnvironmentId.make("local")}
        {...props}
      />
    </PullRequestMarkdownContext>,
  );
}

it.each(["github"])("%s breaks a single newline", async (host) => {
  await using screen = await renderBody(host);
  await expect.element(screen.getByText(/first line/)).toBeInTheDocument();
  expect(screen.container.querySelectorAll("p br")).toHaveLength(1);
});

it.each(["gitlab"])("%s joins a single newline", async (host) => {
  await using screen = await renderBody(host);
  await expect.element(screen.getByText(/first line/)).toBeInTheDocument();
  expect(screen.container.querySelectorAll("p br")).toHaveLength(0);
});

const issueUrl = "https://github.com/acme/app/issues/2";
const issueLink = `[Issue](${issueUrl})`;

it.each([
  { name: "a primary markdown click", text: issueLink, init: {}, claimed: true },
  {
    name: "a primary media-table click",
    text: `<table>\n<tr><td>\n\n${issueLink}\n\n</td><td>\n\nhttps://example.com/shot.png\n\n</td></tr>\n</table>`,
    init: {},
    claimed: true,
  },
  { name: "a control click", text: issueLink, init: { ctrlKey: true }, claimed: false },
  { name: "a command click", text: issueLink, init: { metaKey: true }, claimed: false },
])("routes $name through the appropriate link handler", async ({ text, init, claimed }) => {
  setup();
  const openedUrls: string[] = [];
  await using screen = await renderBody("github", {
    text,
    onOpenUrl: (url) => {
      openedUrls.push(url);
      return true;
    },
  });
  await expect.element(screen.getByRole("link", { name: "Issue" })).toBeInTheDocument();
  const defaultPreventedAtLink: boolean[] = [];
  const anchor = screen.getByRole("link", { name: "Issue" }).element();
  anchor.addEventListener("click", (event) => {
    defaultPreventedAtLink.push(event.defaultPrevented);
    event.preventDefault();
  });
  const click = new MouseEvent("click", {
    bubbles: true,
    cancelable: true,
    button: 0,
    ...init,
  });

  await act(() => anchor.dispatchEvent(click));

  expect(openedUrls).toEqual(claimed ? [issueUrl] : []);
  expect(defaultPreventedAtLink).toEqual(claimed ? [] : [false]);
  expect(click.defaultPrevented).toBe(true);
});

it("keeps issue and PR paths out of the viewer's workspace", async () => {
  setup();
  const environmentId = EnvironmentId.make("local");
  await using screen = await render(
    <PullRequestMarkdown
      text={[
        "Check `~/.agents/skills` and `~/.cursor/skills`, then /tmp/example.ts.",
        "[local](src/main.ts) and [online](https://example.com/docs)",
        "![screenshot](./shot.png)",
      ].join("\n\n")}
      cwd="/repo"
      environmentId={environmentId}
      threadRef={{ environmentId, threadId: ThreadId.make("review") }}
    />,
  );
  await expect.element(screen.getByRole("link", { name: "online" })).toBeInTheDocument();
  expect(screen.container.textContent).toContain(
    "Check ~/.agents/skills and ~/.cursor/skills, then /tmp/example.ts.",
  );
  expect(screen.container.querySelectorAll("a")).toHaveLength(1);
  expect(requested.some((resource) => resource?._tag === "media-file")).toBe(false);
});

it("loads the body's host media in the pull request's repository, not the checkout's", async () => {
  setup();
  const image = "https://github.com/user-attachments/assets/7195f963-51a9-4331-be74-3e06be760422";
  const video = "https://github.com/user-attachments/assets/2f8c1a90-1b2c-4d5e-8f90-abcdef123456";
  await using _screen = await renderBody("github", {
    repository: "enterprise/private",
    text: `![shot](${image})\n\n${video}`,
  });
  await vi.waitFor(() =>
    expect(requested).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          cwd: "/repo",
          url: expect.stringContaining("7195f963"),
          repository: "enterprise/private",
        }),
        expect.objectContaining({
          cwd: "/repo",
          url: expect.stringContaining("2f8c1a90"),
          repository: "enterprise/private",
        }),
      ]),
    ),
  );
});

it("decodes a media link label's character references as the host does", async () => {
  await using screen = await renderBody("github", {
    text: "[Fix &amp; demo](https://example.com/shot.png)",
  });
  await expect.element(screen.getByRole("img", { name: "Fix & demo" })).toBeInTheDocument();
});
