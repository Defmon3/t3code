import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PUSH_HOOKS_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
} from "@t3tools/client-runtime/state/thread-requests";
import {
  approvalExplanationTarget,
  approvalExplanationView,
} from "@t3tools/client-runtime/state/approval-explanations";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { msg, T, useMessages, type Msg } from "gt-react";
import { ShieldIcon } from "lucide-react";
import { memo, use, useId, useState } from "react";
import { type PendingApproval } from "../../session-logic";
import { InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { approvalExplanationAtom } from "../../state/approvalExplanations";
import { ApprovalExplanationPanel } from "./ApprovalExplanationPanel";
import { ApprovalText } from "./ApprovalText";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { ComposerPendingApprovalPanel } from "./ComposerPendingApprovalPanel";
import { PushHooksApprovalDetails } from "./PushHooksApprovalDetails";
import { ToolActivityIconView } from "./TimelineToolActivityIcon";
import { TimelineRowCtx, type TimelineRowSharedState } from "./timelineRowContext";
import { WorkLogRow } from "./WorkLog";

const APPROVAL_PRESENTATION = {
  command: {
    label: msg("Command approval"),
    detailLabel: msg({ context: "noun, shell command awaiting approval" })`Command`,
  },
  "file-change": { label: msg("File change approval"), detailLabel: msg("File change") },
  "file-read": { label: msg("File read approval"), detailLabel: msg("File to read") },
  permission: { label: msg("App permission approval"), detailLabel: msg("Permission request") },
  "mcp-elicitation": { label: msg("App access approval"), detailLabel: msg("App access request") },
} satisfies Record<PendingApproval["requestKind"], { label: string; detailLabel: string | Msg }>;

/** A pending approval as one card: what is asked, the request itself, then the answers. */
export const TimelinePendingApprovalRow = memo(function TimelinePendingApprovalRow({
  approval,
}: {
  approval: PendingApproval;
}) {
  const context = use(TimelineRowCtx);
  if (
    approval.requestKind === "command" &&
    context.threadRef !== null &&
    context.onRespondToApproval !== undefined
  ) {
    return (
      <TimelineCommandApprovalRow
        approval={approval}
        context={context}
        threadRef={context.threadRef}
      />
    );
  }
  return <TimelineBasicApprovalRow approval={approval} context={context} />;
});

function TimelineCommandApprovalRow({
  approval,
  context,
  threadRef,
}: {
  readonly approval: PendingApproval;
  readonly context: TimelineRowSharedState;
  readonly threadRef: ScopedThreadRef;
}) {
  const [expanded, setExpanded] = useState(false);
  const detailId = useId();
  const explanationAtom = approvalExplanationAtom(approvalExplanationTarget(threadRef, approval));
  const result = useAtomValue(explanationAtom);
  const refreshExplanation = useAtomRefresh(explanationAtom);
  const m = useMessages();
  const explanation = approvalExplanationView(result, m);
  const canRespond = approval.responseCapability === "live";
  return (
    <WorkLogRow
      data-v2-item-type="approval_request"
      wrapLabel
      icon={
        <ToolActivityIconView
          icon={undefined}
          fallbackName="terminal"
          className="block size-4 shrink-0 stroke-2 text-icon-muted"
          muted
        />
      }
      label={
        <ComposerPendingApprovalPanel
          approval={approval}
          pendingCount={context.pendingApprovals.size}
          commandExpanded={expanded}
          commandDetailId={detailId}
        />
      }
    >
      <div className="ms-7.5 flex min-w-0 flex-col gap-2 pb-1 text-xs">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {canRespond ? (
            <>
              <span className="inline-flex items-center gap-1 text-warning">
                <ShieldIcon aria-hidden className="size-3 shrink-0" />
                <T>Waiting for approval</T>
              </span>
              {context.onRespondToApproval ? (
                <>
                  <span aria-hidden className="text-muted-foreground">
                    ·
                  </span>
                  <ComposerPendingApprovalActions
                    environmentId={threadRef.environmentId}
                    requestId={approval.requestId}
                    disabled={!context.canOperateThread}
                    isResponding={context.respondingRequestIds.includes(approval.requestId)}
                    canRespond={canRespond}
                    options={approval.options}
                    supportsFeedback={approval.supportsFeedback}
                    explanation={explanation}
                    onRespondToApproval={context.onRespondToApproval}
                    commandExpansion={{
                      expanded,
                      detailId,
                      onToggle: () => setExpanded((value) => !value),
                    }}
                  />
                </>
              ) : null}
            </>
          ) : null}
        </div>
        <ApprovalExplanationPanel
          explanation={explanation}
          waiting={result.waiting}
          onRetry={refreshExplanation}
        />
      </div>
    </WorkLogRow>
  );
}

function TimelineBasicApprovalRow({
  approval,
  context,
}: {
  readonly approval: PendingApproval;
  readonly context: TimelineRowSharedState;
}) {
  const { respondingRequestIds, canOperateThread, onRespondToApproval, activeThreadEnvironmentId } =
    context;
  const m = useMessages();
  const presentation = APPROVAL_PRESENTATION[approval.requestKind];
  // T3 Code's own question reads as the app asking: a plain sentence, then what it names.
  const { pushHooks } = approval;
  const label = pushHooks ? PUSH_HOOKS_APPROVAL_LABEL : presentation.label;
  const canRespond = approval.responseCapability === "live";
  return (
    <div
      role="group"
      aria-label={m(label)}
      data-v2-item-type="approval_request"
      className="my-1.5 flex min-w-0 flex-col gap-2.5 rounded-xl border border-border/60 bg-card p-3 text-xs"
    >
      <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
        <div className="flex min-w-0 flex-1 items-start gap-2">
          <ShieldIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="min-w-0 text-sm font-medium text-foreground wrap-anywhere">
              {m(label)}
            </span>
            {approval.appName ? (
              <span className="min-w-0 truncate text-muted-foreground">{approval.appName}</span>
            ) : null}
          </div>
        </div>
        {approval.fullAccessOverride ? (
          <span className="ms-auto">
            <Popover>
              <PopoverTrigger openOnHover render={<InlineButton tone="muted" />}>
                {m(FULL_ACCESS_OVERRIDE_QUESTION)}
              </PopoverTrigger>
              <PopoverPopup
                aria-label={m(FULL_ACCESS_OVERRIDE_QUESTION)}
                tooltipStyle
                side="top"
                className="max-w-[min(22rem,calc(100vw-2rem))] whitespace-normal"
              >
                {fullAccessOverrideExplanation(approval.fullAccessOverride, m)}
              </PopoverPopup>
            </Popover>
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-background px-2.5 py-2">
        {pushHooks ? (
          <>
            <span className="block min-w-0 text-foreground select-text! wrap-anywhere">
              {m(PUSH_HOOKS_APPROVAL_QUESTION)}
            </span>
            <PushHooksApprovalDetails pushHooks={pushHooks} />
          </>
        ) : (
          <ApprovalText
            text={approval.detail || m(presentation.label)}
            label={m(presentation.detailLabel)}
            {...(approval.requestKind === "command"
              ? {}
              : { className: "font-sans text-muted-foreground" })}
          />
        )}
      </div>
      {approval.reason ? (
        <p className="text-muted-foreground select-text wrap-anywhere">{approval.reason}</p>
      ) : null}
      {canRespond ? (
        onRespondToApproval ? (
          <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
            <ComposerPendingApprovalActions
              environmentId={activeThreadEnvironmentId}
              requestId={approval.requestId}
              disabled={!canOperateThread}
              isResponding={respondingRequestIds.includes(approval.requestId)}
              canRespond={canRespond}
              options={approval.options}
              onRespondToApproval={onRespondToApproval}
            />
          </div>
        ) : null
      ) : (
        <p className="text-warning-foreground">
          <T>Provider process is gone. Interrupt or restart the run to respond.</T>
        </p>
      )}
    </div>
  );
}
