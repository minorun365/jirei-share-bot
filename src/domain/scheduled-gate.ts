// 定期処理（グラレコ生成・Knowledge Base 同期）で AgentCore を起こすかどうかを決める。
// 2分おき・15分おきの起動が毎回 AgentCore のセッションを立てると、仕事が無くても
// 1日に数百回の呼び出しになり、実行時間の課金が利用者の質問の分より大きくなりやすい。
// Lambda 側で DynamoDB と取り込みジョブの状態を読み、仕事があるときだけ起こす。

export interface CaseGateItem {
  readonly case_id?: string;
  readonly status?: string;
  readonly graphic_status?: string;
  readonly graphic_due_epoch?: number | string;
  readonly updated_at?: string;
  readonly graphic_requested_at?: string;
  readonly graphic_generated_at?: string;
}

export interface IngestionJobSummary {
  readonly status?: string;
  readonly startedAt?: Date;
}

/** 生成期限を過ぎた pending のグラレコが1件でもあるか（ランタイムの scan_due_graphic_cases と同じ条件） */
export function hasDueGraphic(items: readonly CaseGateItem[], nowEpochSeconds: number): boolean {
  return items.some((item) => {
    if (!item.case_id || item.status === "archived" || item.graphic_status !== "pending") {
      return false;
    }
    const due = Number(item.graphic_due_epoch ?? 0);
    return Number.isFinite(due) && due <= nowEpochSeconds;
  });
}

/** 最後の取り込みから24時間たったら、変更が見つからなくても同期する（直接の削除など、時刻に残らない変更の取りこぼし対策） */
export const KNOWLEDGE_BASE_FORCE_SYNC_MS = 24 * 60 * 60 * 1000;
/** 取り込み開始の直前に書かれた変更を落とさないための余裕 */
const CHANGE_MARGIN_MS = 60 * 1000;

export type KnowledgeBaseSyncDecision =
  | { readonly sync: true; readonly reason: "no_previous_job" | "previous_job_not_complete" | "daily_refresh" | "cases_changed" }
  | { readonly sync: false; readonly reason: "job_running" | "no_changes" };

export function decideKnowledgeBaseSync(
  items: readonly CaseGateItem[],
  lastJob: IngestionJobSummary | undefined,
  nowMs: number
): KnowledgeBaseSyncDecision {
  if (!lastJob?.startedAt) {
    return { sync: true, reason: "no_previous_job" };
  }
  if (lastJob.status === "STARTING" || lastJob.status === "IN_PROGRESS" || lastJob.status === "STOPPING") {
    return { sync: false, reason: "job_running" };
  }
  if (lastJob.status !== "COMPLETE") {
    return { sync: true, reason: "previous_job_not_complete" };
  }
  const startedMs = lastJob.startedAt.getTime();
  if (nowMs - startedMs >= KNOWLEDGE_BASE_FORCE_SYNC_MS) {
    return { sync: true, reason: "daily_refresh" };
  }
  const latestChangeMs = latestCaseChangeMs(items);
  if (latestChangeMs !== undefined && latestChangeMs >= startedMs - CHANGE_MARGIN_MS) {
    return { sync: true, reason: "cases_changed" };
  }
  return { sync: false, reason: "no_changes" };
}

export function latestCaseChangeMs(items: readonly CaseGateItem[]): number | undefined {
  let latest: number | undefined;
  for (const item of items) {
    for (const value of [item.updated_at, item.graphic_requested_at, item.graphic_generated_at]) {
      if (!value) continue;
      const ms = Date.parse(value);
      if (Number.isFinite(ms) && (latest === undefined || ms > latest)) {
        latest = ms;
      }
    }
  }
  return latest;
}
