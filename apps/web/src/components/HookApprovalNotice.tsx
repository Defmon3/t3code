import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CircleAlertIcon } from "lucide-react";

import { pendingHookApprovalRequestsAtom } from "../state/hookApprovals";
import { buildThreadRouteParams } from "../threadRoutes";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./ui/tooltip";

export function HookApprovalNotice() {
  const gt = useGT();
  const request = useAtomValue(pendingHookApprovalRequestsAtom)[0] ?? null;

  if (request === null) return null;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Link
            aria-label={gt`Open pending custom hook approval`}
            className="pointer-events-auto inline-flex size-[var(--workspace-titlebar-control-size)] items-center justify-center rounded-md text-warning outline-none hover:bg-warning/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            params={buildThreadRouteParams(request)}
            to="/$environmentId/$threadId"
          >
            <CircleAlertIcon aria-hidden className="size-4" />
          </Link>
        }
      />
      <TooltipPopup side="bottom">
        <T>Custom hook approval needed</T>
      </TooltipPopup>
    </Tooltip>
  );
}
