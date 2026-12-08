import {
  approvalJudgementLabels,
  type ApprovalExplanationView,
} from "@t3tools/client-runtime/state/approval-explanations";
import { T, Var, useMessages } from "gt-react";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

export function ApprovalExplanationPanel({
  explanation,
  waiting,
  onRetry,
}: {
  readonly explanation: ApprovalExplanationView;
  readonly waiting: boolean;
  readonly onRetry: () => void;
}) {
  const m = useMessages();
  return (
    <div
      className="flex w-full min-w-0 flex-col gap-2 border-t border-border pt-2 text-sm leading-relaxed"
      aria-live="polite"
    >
      <span className="font-medium">
        <T>AI explanation</T>
      </span>
      {explanation.status === "ready" ? (
        <>
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
            <Badge
              size="lg"
              variant={
                explanation.judgement.verdict === "safe"
                  ? "success"
                  : explanation.judgement.verdict === "unsafe"
                    ? "error"
                    : "warning"
              }
            >
              <T>
                AI judgement: <Var>{m(approvalJudgementLabels[explanation.judgement.verdict])}</Var>
              </T>
            </Badge>
            <span className="min-w-0 flex-1 basis-48 whitespace-pre-wrap wrap-anywhere">
              {explanation.judgement.reason}
            </span>
          </span>
          <ul className="list-disc space-y-1 ps-5">
            {explanation.operations.map((operation) => (
              <li key={JSON.stringify(operation)} className="wrap-anywhere">
                <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5">
                  <span className="font-medium">{operation.action}:</span>
                  <span className="min-w-0 flex-1 basis-48 font-mono whitespace-pre-wrap wrap-anywhere">
                    {operation.detail}
                  </span>
                  {operation.note ? (
                    <span className="whitespace-pre-wrap text-muted-foreground wrap-anywhere">
                      {operation.note}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <span className="whitespace-pre-wrap wrap-anywhere">{explanation.message}</span>
      )}
      {explanation.status === "error" ? (
        <span>
          <Button size="sm-multiline" variant="outline" disabled={waiting} onClick={onRetry}>
            <T>Retry explanation</T>
          </Button>
        </span>
      ) : null}
    </div>
  );
}
