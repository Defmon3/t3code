import type { AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { CircleCheckIcon, MessageSquareIcon, RotateCcwIcon, SendIcon, XIcon } from "lucide-react";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { useAtomCommand } from "~/state/use-atom-command";

import { Button } from "../ui/button";
import { Popover, PopoverClose, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { Textarea } from "../ui/textarea";
import { toastManager } from "../ui/toast";
import { prepareCommentSubmission, submitComposerComment } from "./CommentComposer.logic";

type CommentPayload = {
  readonly environmentId: EnvironmentId;
  readonly input: {
    readonly projectId: ProjectId;
    readonly repository: string;
    readonly number: number;
    readonly body: string;
  };
};

export function CommentComposer({
  environmentId,
  detail,
  label,
  command,
  followUpAction = null,
  actionPending = false,
  onCommentAction,
  onCommented,
}: {
  environmentId: EnvironmentId;
  detail: {
    readonly projectId: ProjectId;
    readonly repository: string;
    readonly number: number;
  };
  label: string;
  command: AtomCommand<CommentPayload, unknown, unknown>;
  actionPending?: boolean;
  followUpAction?: "close" | "reopen" | null;
  onCommentAction?: (
    body: string,
    action: "close" | "reopen",
  ) => Promise<{ readonly commentPosted: boolean }>;
  onCommented: () => void;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState<"comment" | "close" | "reopen" | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const postComment = useAtomCommand(command, { reportFailure: false });
  const submit = async (action: "comment" | "close" | "reopen") => {
    const trimmed = prepareCommentSubmission(body, submitting !== null || actionPending);
    if (trimmed === null) return;
    setSubmitting(action);
    const result = await submitComposerComment({
      body: trimmed,
      action,
      onCommentAction,
      postComment: (comment) =>
        postComment({
          environmentId,
          input: {
            projectId: detail.projectId,
            repository: detail.repository,
            number: detail.number,
            body: comment,
          },
        }),
    });
    setSubmitting(null);
    if (result === "failed") {
      toastManager.add({ type: "error", title: gt`Could not post the comment` });
      return;
    }
    if (result === "retained") return;
    setBody("");
    setOpen(false);
    if (action === "comment") onCommented();
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button size="icon" variant="glass" />} aria-label={label}>
        <MessageSquareIcon className="size-4" />
      </PopoverTrigger>
      <PopoverPopup
        keepMounted
        side="top"
        align="end"
        sideOffset={8}
        width="lg"
        initialFocus={textareaRef}
        aria-label={label}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <PopoverTitle>{label}</PopoverTitle>
          <PopoverClose
            render={<Button size="icon-xs" variant="ghost" />}
            aria-label={gt`Close composer`}
          >
            <XIcon className="size-3.5" />
          </PopoverClose>
        </div>
        <div className="space-y-2">
          <Textarea
            ref={textareaRef}
            // Locked while posting: the body is cleared on success, which would otherwise throw
            // away a new draft typed while the request was still in flight.
            disabled={submitting !== null || actionPending}
            value={body}
            rows={3}
            placeholder={gt`Leave a comment`}
            aria-label={label}
            onChange={(event) => setBody(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (
                event.key === "Enter" &&
                (event.metaKey || event.ctrlKey) &&
                !event.shiftKey &&
                !event.altKey
              ) {
                event.preventDefault();
                event.stopPropagation();
                if (!event.repeat) void submit("comment");
              }
            }}
          />
          <div className="flex flex-wrap justify-end gap-2">
            {followUpAction === null || !onCommentAction ? null : (
              <Button
                size="xs"
                variant={followUpAction === "close" ? "destructive-outline" : "outline"}
                disabled={body.trim().length === 0 || submitting !== null || actionPending}
                onClick={() => void submit(followUpAction)}
              >
                {followUpAction === "close" ? (
                  <CircleCheckIcon className="size-3.5" />
                ) : (
                  <RotateCcwIcon className="size-3.5" />
                )}
                {submitting === followUpAction
                  ? followUpAction === "close"
                    ? gt`Closing...`
                    : gt`Reopening...`
                  : followUpAction === "close"
                    ? gt`Close with comment`
                    : gt`Reopen with comment`}
              </Button>
            )}
            <Button
              size="xs"
              variant="outline"
              disabled={body.trim().length === 0 || submitting !== null || actionPending}
              onClick={() => void submit("comment")}
            >
              <SendIcon className="size-3.5" />
              {submitting === "comment" ? gt`Posting...` : gt`Comment`}
            </Button>
          </div>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
