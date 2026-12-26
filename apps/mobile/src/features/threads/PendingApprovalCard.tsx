import { Button } from "../../components/ui/Button";
import { AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { RuntimeRequestId } from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderApprovalOption } from "@t3tools/contracts/providerPolicy";
import {
  hookApprovalBypassSteps,
  hookApprovalDurations,
} from "@t3tools/client-runtime/state/hook-approvals";
import { Menu } from "../../components/ui/Menu";
import {
  type ApprovalTextPart,
  approvalTextParts,
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
  PROJECT_APPROVAL_LABEL,
  PUSH_HOOKS_APPROVAL_QUESTION,
  pushHooksApprovalRows,
  sendApprovalFeedback,
  type ApprovalResponder,
} from "@t3tools/client-runtime/state/thread-requests";
import { T, useGT, useMessages, plural, part as gtPart } from "gt-react-native";
import { type ComponentRef, type ReactNode, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import {
  approvalExplanationTarget,
  approvalExplanationView,
  approvalJudgementLabels,
  approvalRejectionDraftKey,
  approvalRejectionReason,
  type ApprovalExplanationView,
  type ApprovalRejectionDraft,
} from "@t3tools/client-runtime/state/approval-explanations";
import { approvalExplanationAtom } from "../../state/approvalExplanations";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { PendingApproval } from "@t3tools/client-runtime/work-log/thread-feed";
import { cn } from "../../lib/cn";
import { useEnvironmentScope } from "../../state/session";

export interface PendingApprovalCardProps {
  readonly disabled?: boolean;
  readonly canOperateThread: boolean;
  readonly approval: PendingApproval;
  readonly threadRef: ScopedThreadRef;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly onRespond: ApprovalResponder;
}

export function PendingApprovalCard(props: PendingApprovalCardProps) {
  const key = approvalRejectionDraftKey(props.threadRef, props.approval);
  return props.approval.requestKind === "command" ? (
    <CommandPendingApprovalCard key={key} {...props} />
  ) : (
    <PendingApprovalCardContent key={key} {...props} />
  );
}

function CommandPendingApprovalCard(props: PendingApprovalCardProps) {
  const m = useMessages();
  const explanationAtom = approvalExplanationAtom(
    approvalExplanationTarget(props.threadRef, props.approval),
  );
  const result = useAtomValue(explanationAtom);
  const refreshExplanation = useAtomRefresh(explanationAtom);
  return (
    <PendingApprovalCardContent
      {...props}
      explanation={{
        view: approvalExplanationView(result, m),
        waiting: result.waiting,
        refresh: refreshExplanation,
      }}
    />
  );
}

function PendingApprovalCardContent(
  props: PendingApprovalCardProps & {
    readonly explanation?: {
      readonly view: ApprovalExplanationView;
      readonly waiting: boolean;
      readonly refresh: () => void;
    };
  },
) {
  const gt = useGT();
  const m = useMessages();
  const canRememberApproval = useEnvironmentScope(
    props.threadRef.environmentId,
    AuthSettingsWriteScope,
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const preferencesReady = AsyncResult.isSuccess(preferences) && !preferences.waiting;
  const rememberedDuration = AsyncResult.isSuccess(preferences)
    ? (preferences.value.rememberedHookApprovalDuration ??
      DEFAULT_CLIENT_SETTINGS.rememberedHookApprovalDuration)
    : DEFAULT_CLIENT_SETTINGS.rememberedHookApprovalDuration;
  const { bypass, pushHooks } = props.approval;
  const options: ReadonlyArray<ProviderApprovalOption> = props.approval.options ?? [
    { decision: "accept", label: gt`Allow once` },
    { decision: "acceptForSession", label: gt`Allow session` },
    {
      decision: "decline",
      label: gt({ context: "verb, rejects the approval request" })`Decline`,
    },
  ];
  const warning = options.find((option) => option.warning)?.warning;
  const responseOptions = options.filter(
    (option) => option.scope !== "project" || canRememberApproval,
  );
  const canRespond = props.approval.responseCapability === "live";
  const disabled =
    props.disabled || !canRespond || props.respondingApprovalId === props.approval.requestId;
  const [explanationOpen, setExplanationOpen] = useState(false);
  const [commandExpanded, setCommandExpanded] = useState(false);
  const [draft, setDraft] = useState<ApprovalRejectionDraft>({ status: "untouched" });
  const [feedbackFailed, setFeedbackFailed] = useState(false);
  const isCommand = props.approval.requestKind === "command";
  const commandScrollClassName = cn(
    "grow-0 rounded-lg border border-border bg-card",
    commandExpanded ? "max-h-96" : "max-h-24",
  );
  const responseDisabled = disabled || !props.canOperateThread;
  const canRejectWithReason =
    props.approval.supportsFeedback && options.some((option) => option.decision === "decline");
  const reason = approvalRejectionReason(
    draft,
    props.explanation?.view,
    canRejectWithReason === true,
  );

  async function rejectWithReason() {
    if (responseDisabled || !canRejectWithReason || reason === null) return;
    setDraft({ status: "edited", reason });
    if (await sendApprovalFeedback(props.approval, reason, props.onRespond)) {
      setDraft({ status: "dismissed" });
      setFeedbackFailed(false);
    } else {
      setFeedbackFailed(true);
    }
  }
  return (
    <View
      className={cn(
        "gap-2.5 rounded-[20px] border p-4",
        bypass ? "border-danger-border bg-danger" : "border-border bg-card-alt",
      )}
    >
      {bypass ? (
        <View className="flex-row items-center gap-2">
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-danger-foreground"
          />
          <Text className="min-w-0 flex-1 font-t3-bold text-sm text-danger-foreground">
            <T>BYPASS ATTEMPT</T>
          </Text>
        </View>
      ) : (
        <Text className="font-t3-bold text-2xs tracking-[1.1px] text-foreground-secondary">
          {gt`Approval needed`.toUpperCase()}
        </Text>
      )}
      <Text className="font-t3-bold text-lg text-foreground">
        {pushHooks
          ? m(PUSH_HOOKS_APPROVAL_QUESTION)
          : (props.approval.appName ?? props.approval.requestKind)}
      </Text>
      {bypass ? (
        <View className="gap-1">
          <Text selectable className="font-t3-bold text-sm text-danger-foreground">
            {gt`Rule: ${{ rule: bypass.rule }}`}
          </Text>
          <Text selectable className="text-sm text-foreground">
            {gt`Technique: ${{ technique: bypass.technique }} · Tier ${{ tier: bypass.tier }}`}
          </Text>
          <Text selectable className="text-sm leading-normal text-foreground">
            {bypass.reasoning}
          </Text>
        </View>
      ) : null}
      {pushHooks ? (
        <View className="gap-1.5">
          {pushHooksApprovalRows(pushHooks, m).map((row, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- rows never reorder and two hooks may read alike
            <View key={index} className="gap-0.5">
              <Text className="font-sans text-xs text-foreground-muted">{row.label}</Text>
              <Text selectable className="font-sans text-sm leading-normal text-foreground">
                {row.name ? `${row.name}  ` : null}
                <Text className="font-mono text-sm text-foreground">{row.code}</Text>
              </Text>
            </View>
          ))}
        </View>
      ) : isCommand && bypass ? (
        <ScrollView
          className={commandScrollClassName}
          nestedScrollEnabled
          accessibilityLabel={gt`Command`}
          showsVerticalScrollIndicator
        >
          <View className="gap-1 p-3">
            {hookApprovalBypassSteps(bypass).map((step, index) => (
              <ApprovalDetail
                key={step.key}
                selectable
                textClassName={cn(
                  "font-mono text-base leading-normal",
                  step.triggered
                    ? "bg-danger font-t3-bold text-danger-foreground"
                    : "text-foreground",
                )}
                text={
                  step.triggered
                    ? gt`Step ${{ step: index + 1 }} · TRIGGERED: ${{ command: step.command }}`
                    : gt`Step ${{ step: index + 1 }}: ${{ command: step.command }}`
                }
              />
            ))}
          </View>
        </ScrollView>
      ) : isCommand ? (
        <ApprovalDetail
          selectable
          text={props.approval.command ?? props.approval.detail ?? gt`Command details unavailable`}
          textClassName="p-3 font-mono text-base leading-normal text-foreground"
          scrollClassName={commandScrollClassName}
          accessibilityLabel={gt`Command`}
        />
      ) : props.approval.detail ? (
        <ApprovalDetail text={props.approval.detail} />
      ) : null}
      {bypass ? (
        <View className="gap-1">
          <Text selectable className="text-xs text-foreground">
            {gt`Runtime: ${{ runtime: bypass.runtime }} · Model: ${{ model: bypass.model }}`}
          </Text>
          {commandExpanded ? (
            <>
              <Text selectable className="text-xs text-foreground">
                {gt`Session: ${{ value: bypass.sessionId }}`}
              </Text>
              <Text selectable className="text-xs text-foreground">
                {gt`Thread: ${{ value: bypass.threadTitle }}`}
              </Text>
              <Text selectable className="text-xs text-foreground">
                {gt`Thread ID: ${{ value: bypass.threadId }}`}
              </Text>
            </>
          ) : (
            <Text className="text-xs text-foreground-secondary">
              <T>Expand to see session and thread details.</T>
            </Text>
          )}
        </View>
      ) : null}
      {isCommand && props.approval.cwd ? (
        <View className="gap-1">
          <Text className="font-t3-bold text-sm text-foreground">
            <T>Working directory</T>
          </Text>
          <Text selectable className="font-mono text-sm text-foreground">
            {props.approval.cwd}
          </Text>
        </View>
      ) : null}
      {props.approval.reason && props.approval.reason !== bypass?.rule ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">
          {props.approval.reason}
        </Text>
      ) : null}
      {props.approval.sessionApprovalScope ? (
        <Text className="font-sans text-xs leading-normal text-foreground-secondary">
          {props.approval.sessionApprovalScope}
        </Text>
      ) : null}
      {props.approval.fullAccessOverride ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: explanationOpen }}
          onPress={() => setExplanationOpen((open) => !open)}
        >
          <Text className="font-t3-bold text-xs text-foreground-secondary underline">
            {m(FULL_ACCESS_OVERRIDE_QUESTION)}
          </Text>
          {explanationOpen ? (
            <Text className="mt-1 font-sans text-xs leading-normal text-foreground-muted">
              {fullAccessOverrideExplanation(props.approval.fullAccessOverride, m)}
            </Text>
          ) : null}
        </Pressable>
      ) : null}
      {!canRespond ? (
        <Text className="font-sans text-sm leading-5 text-foreground-muted">
          <T>
            The provider process for this request is no longer available. Interrupt or restart the
            run to continue.
          </T>
        </Text>
      ) : null}
      {warning ? (
        <Text className="font-sans text-xs leading-normal text-warning-foreground">{warning}</Text>
      ) : null}
      {props.explanation ? (
        <CommandApprovalExplanation
          explanation={props.explanation.view}
          waiting={props.explanation.waiting}
          onRefresh={props.explanation.refresh}
        />
      ) : null}
      {canRejectWithReason && reason !== null ? (
        <View className="gap-2">
          <Text className="font-t3-bold text-sm text-foreground">
            <T>Reason for rejection</T>
          </Text>
          <AppTextInput
            autoFocus={draft.status === "manual"}
            multiline
            accessibilityLabel={gt`Reason for rejection`}
            placeholder={gt`Tell the agent what to change`}
            textAlignVertical="top"
            value={reason}
            editable={!responseDisabled}
            onChangeText={(text) => {
              setDraft({ status: "edited", reason: text });
              setFeedbackFailed(false);
            }}
          />
          {feedbackFailed ? (
            <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
              <T>Rejection failed. Your reason is kept. Try again.</T>
            </Text>
          ) : null}
          <View className="flex-row flex-wrap gap-2.5">
            <Button
              label={gt`Cancel`}
              tone="secondary"
              disabled={props.respondingApprovalId === props.approval.requestId}
              onPress={() => {
                setDraft({ status: "dismissed" });
                setFeedbackFailed(false);
              }}
            />
            <Button
              label={gt`Reject with reason`}
              tone="danger"
              loading={props.respondingApprovalId === props.approval.requestId}
              disabled={responseDisabled || !reason.trim()}
              onPress={() => void rejectWithReason()}
            />
          </View>
        </View>
      ) : null}
      <View className="gap-2">
        {isCommand ? (
          <Button
            label={commandExpanded ? gt`Collapse` : gt`Expand`}
            tone="secondary"
            expanded={commandExpanded}
            onPress={() => setCommandExpanded((expanded) => !expanded)}
            fullWidth
          />
        ) : null}
        {responseOptions.map((option) =>
          props.approval.supportsTimedApproval && option.decision === "acceptForSession" ? (
            <View key={option.decision} className="flex-row items-center gap-2.5">
              <View className="min-w-0 flex-1">
                <Button
                  label={m(hookApprovalDurations[rememberedDuration].approvalLabel)}
                  tone="secondary"
                  disabled={responseDisabled || !preferencesReady}
                  onPress={() => {
                    if (!responseDisabled && preferencesReady)
                      void props.onRespond(
                        props.approval.requestId,
                        "acceptForSession",
                        undefined,
                        rememberedDuration,
                      );
                  }}
                  fullWidth
                />
              </View>
              <Menu
                title={gt`Approval duration`}
                actions={Object.values(hookApprovalDurations).map((choice) => ({
                  id: choice.duration,
                  title: m(choice.label),
                  attributes: { disabled: responseDisabled || !preferencesReady },
                }))}
                onPressAction={({ nativeEvent }) => {
                  const choice = Object.values(hookApprovalDurations).find(
                    (value) => value.duration === nativeEvent.event,
                  );
                  if (!responseDisabled && preferencesReady && choice) {
                    void savePreferences({ rememberedHookApprovalDuration: choice.duration });
                    void props.onRespond(
                      props.approval.requestId,
                      "acceptForSession",
                      undefined,
                      choice.duration,
                    );
                  }
                }}
              >
                <Button
                  label="▾"
                  accessibilityLabel={gt`Approval duration`}
                  disabled={responseDisabled || !preferencesReady}
                  onPress={() => {}}
                />
              </Menu>
            </View>
          ) : (
            <Button
              key={option.decision}
              label={
                option.scope === "project"
                  ? m(PROJECT_APPROVAL_LABEL)
                  : props.approval.hookRequestId === undefined
                    ? option.label
                    : m(option.label)
              }
              tone={
                option.decision === "accept"
                  ? "primary"
                  : option.decision === "decline"
                    ? "danger"
                    : "secondary"
              }
              disabled={responseDisabled}
              onPress={() => void props.onRespond(props.approval.requestId, option.decision)}
              fullWidth
            />
          ),
        )}
        {canRejectWithReason && reason === null ? (
          <Button
            label={gt`Reject with reason`}
            tone="secondary"
            expanded={reason !== null}
            disabled={responseDisabled}
            onPress={() => {
              setDraft({ status: "manual" });
              setFeedbackFailed(false);
            }}
            fullWidth
          />
        ) : null}
      </View>
      {!props.canOperateThread ? (
        <Text className="font-sans text-xs text-foreground-muted">
          <T>This connection cannot respond to approvals.</T>
        </Text>
      ) : null}
    </View>
  );
}

function CommandApprovalExplanation({
  explanation,
  waiting,
  onRefresh,
}: {
  readonly explanation: ApprovalExplanationView;
  readonly waiting: boolean;
  readonly onRefresh: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <View className="gap-2 border-t border-border pt-3" accessibilityLiveRegion="polite">
      <Text className="font-t3-bold text-sm text-foreground">
        <T>AI explanation</T>
      </Text>
      {explanation.status === "ready" ? (
        <>
          <Text
            className={cn(
              "font-t3-bold text-sm leading-normal",
              explanation.judgement.verdict === "safe"
                ? "text-foreground"
                : explanation.judgement.verdict === "unsafe"
                  ? "text-danger-foreground"
                  : "text-warning-foreground",
            )}
          >
            {gt`AI judgement: ${{ verdict: m(approvalJudgementLabels[explanation.judgement.verdict]) }}`}
          </Text>
          <Text className="font-sans text-sm leading-normal text-foreground">
            {explanation.judgement.reason}
          </Text>
          <View className="gap-1" role="list">
            {explanation.operations.map((operation) => (
              <View
                key={JSON.stringify(operation)}
                className="flex-row items-start gap-2"
                role="listitem"
                accessible
              >
                <Text className="text-sm leading-normal text-foreground-secondary" aria-hidden>
                  •
                </Text>
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text selectable className="text-sm leading-normal text-foreground">
                    <Text className="font-t3-bold">{operation.action}: </Text>
                    <Text className="font-mono">{operation.detail}</Text>
                  </Text>
                  {operation.note ? (
                    <Text className="text-sm leading-normal text-foreground-secondary">
                      {operation.note}
                    </Text>
                  ) : null}
                </View>
              </View>
            ))}
          </View>
        </>
      ) : (
        <Text className="font-sans text-sm leading-normal text-foreground">
          {explanation.message}
        </Text>
      )}
      {explanation.status === "error" ? (
        <Button
          label={gt`Retry explanation`}
          tone="secondary"
          disabled={waiting}
          loading={waiting}
          onPress={onRefresh}
        />
      ) : null}
    </View>
  );
}

function ApprovalDetail({
  text,
  textClassName = "font-sans text-sm leading-normal text-foreground-secondary",
  scrollClassName,
  accessibilityLabel,
  selectable,
}: {
  readonly text: string;
  readonly textClassName?: string;
  readonly scrollClassName?: string;
  readonly accessibilityLabel?: string;
  readonly selectable?: boolean;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const { parts, tail, hiddenLength } = approvalTextParts(text);
  const content = (
    <ApprovalTextParts parts={parts} className={textClassName} selectable={selectable} />
  );

  return (
    <>
      <ApprovalTextScroll className={scrollClassName} accessibilityLabel={accessibilityLabel}>
        {content}
      </ApprovalTextScroll>
      {hiddenLength > 0 ? (
        <>
          <Text className="font-sans text-xs leading-normal text-warning-foreground">
            {gt`${plural(
              { count: hiddenLength },
              {
                one: gtPart`… ${{ hidden: hiddenLength.toLocaleString(locale) }} character in the middle is not shown.`,
                other: gtPart`… ${{ hidden: hiddenLength.toLocaleString(locale) }} characters in the middle are not shown.`,
              },
            )} The text ends with:`}
          </Text>
          <ApprovalTextScroll className={scrollClassName} fromEnd>
            <ApprovalTextParts parts={tail} className={textClassName} selectable={selectable} />
          </ApprovalTextScroll>
        </>
      ) : null}
    </>
  );
}

function ApprovalTextScroll(props: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly accessibilityLabel?: string;
  readonly fromEnd?: boolean;
}) {
  const box = useRef<ComponentRef<typeof ScrollView>>(null);
  return (
    <ScrollView
      ref={box}
      className={cn("grow-0", props.className ?? "max-h-40")}
      accessibilityLabel={props.accessibilityLabel}
      nestedScrollEnabled
      alwaysBounceVertical={false}
      onContentSizeChange={
        props.fromEnd ? () => box.current?.scrollToEnd({ animated: false }) : undefined
      }
    >
      {props.children}
    </ScrollView>
  );
}

function ApprovalTextParts(props: {
  readonly parts: ReadonlyArray<ApprovalTextPart>;
  readonly className: string;
  readonly selectable?: boolean;
}) {
  return (
    <Text className={props.className} selectable={props.selectable}>
      {props.parts.map((part, index) =>
        part.named ? (
          // why: A second font inside wrapped lines makes Android lay the text out shorter
          // than it draws, which cuts off its last lines.
          // oxlint-disable-next-line react/no-array-index-key -- parts never reorder and two may read alike
          <Text key={index} className="text-warning-foreground">
            {part.text}
          </Text>
        ) : (
          part.text
        ),
      )}
    </Text>
  );
}
