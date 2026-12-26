import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { expect, it } from "vite-plus/test";

import { prepareCommentSubmission, submitComposerComment } from "./CommentComposer.logic";

it.each([false, true])(
  "keeps the draft unless the combined action posted it: %s",
  async (commentPosted) => {
    const result = await submitComposerComment({
      body: "Done",
      action: "close",
      postComment: async () => {
        throw new Error("A combined action must post its own comment");
      },
      onCommentAction: async () => ({ commentPosted }),
    });

    expect(result).toBe(commentPosted ? "posted" : "retained");
  },
);

it("keeps a draft while posting is blocked and posts it once unblocked", async () => {
  const posted: string[] = [];
  const body = "  Draft  ";

  expect(prepareCommentSubmission(body, true)).toBeNull();
  const ready = prepareCommentSubmission(body, false);
  expect(ready).toBe("Draft");
  if (ready === null) throw new Error("The unblocked comment must be ready");
  const result = await submitComposerComment({
    body: ready,
    action: "comment",
    postComment: async (comment) => {
      posted.push(comment);
      return AsyncResult.success(undefined);
    },
  });

  expect(result).toBe("posted");
  expect(posted).toEqual(["Draft"]);
});

it("keeps the draft when posting fails", async () => {
  const result = await submitComposerComment({
    body: "Draft",
    action: "comment",
    postComment: async () =>
      AsyncResult.failure(Cause.fail(new Error("Comment service unavailable"))),
  });

  expect(result).toBe("failed");
});
