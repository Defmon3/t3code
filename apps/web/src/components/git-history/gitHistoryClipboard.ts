import { stackedThreadToast, toastManager } from "../ui/toast";
import { msg } from "gt-react";
import { m } from "../../i18n/messages";

export function reportCommitHashCopyFailure(error: Error): void {
  toastManager.add(
    stackedThreadToast({
      type: "error",
      title: m(msg("Could not copy commit hash")),
      description: error.message,
    }),
  );
}
