import type { AtomCommandResult } from "@t3tools/client-runtime/state/runtime";

export function prepareCommentSubmission(body: string, blocked: boolean): string | null {
  const trimmed = body.trim();
  return blocked || trimmed.length === 0 ? null : trimmed;
}

export async function submitComposerComment(input: {
  readonly body: string;
  readonly action: "comment" | "close" | "reopen";
  readonly postComment: (body: string) => Promise<AtomCommandResult<unknown, unknown>>;
  readonly onCommentAction?:
    | ((body: string, action: "close" | "reopen") => Promise<{ readonly commentPosted: boolean }>)
    | undefined;
}): Promise<"posted" | "retained" | "failed"> {
  if (input.action !== "comment") {
    if (!input.onCommentAction) return "retained";
    const result = await input.onCommentAction(input.body, input.action);
    return result.commentPosted ? "posted" : "retained";
  }
  const result = await input.postComment(input.body);
  return result._tag === "Failure" ? "failed" : "posted";
}
