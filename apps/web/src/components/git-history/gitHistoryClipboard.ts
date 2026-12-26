import { stackedThreadToast, toastManager } from "../ui/toast";
import { msg, type M } from "gt-react";

export function reportCommitHashCopyFailure(error: Error, m: M): void {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(msg("Could not copy commit hash")),
      description: error.message,
    }),
  );
}
