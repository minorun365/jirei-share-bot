import { describe, expect, it } from "vitest";
import { decideKnowledgeBaseSync, hasDueGraphic, KNOWLEDGE_BASE_FORCE_SYNC_MS } from "../src/domain/scheduled-gate.js";

const now = Date.parse("2026-06-15T03:00:00Z");
const nowSec = Math.floor(now / 1000);

describe("hasDueGraphic", () => {
  it("is false when nothing is pending", () => {
    expect(hasDueGraphic([{ case_id: "a", graphic_status: "ready" }], nowSec)).toBe(false);
  });
  it("waits until the due time and ignores archived cases", () => {
    expect(hasDueGraphic([{ case_id: "a", graphic_status: "pending", graphic_due_epoch: nowSec + 60 }], nowSec)).toBe(false);
    expect(hasDueGraphic([{ case_id: "a", status: "archived", graphic_status: "pending", graphic_due_epoch: nowSec - 60 }], nowSec)).toBe(false);
    expect(hasDueGraphic([{ case_id: "a", graphic_status: "pending", graphic_due_epoch: String(nowSec - 60) }], nowSec)).toBe(true);
  });
});

describe("decideKnowledgeBaseSync", () => {
  const job = (minutesAgo: number, status = "COMPLETE") => ({ status, startedAt: new Date(now - minutesAgo * 60_000) });
  const changed = (minutesAgo: number) => ({ case_id: "a", updated_at: new Date(now - minutesAgo * 60_000).toISOString() });

  it("syncs when there is no previous job or it failed", () => {
    expect(decideKnowledgeBaseSync([], undefined, now)).toEqual({ sync: true, reason: "no_previous_job" });
    expect(decideKnowledgeBaseSync([], job(30, "FAILED"), now).sync).toBe(true);
  });
  it("does not start another job while one is running", () => {
    expect(decideKnowledgeBaseSync([changed(1)], job(2, "IN_PROGRESS"), now)).toEqual({ sync: false, reason: "job_running" });
  });
  it("syncs only when a case changed after the last job started", () => {
    expect(decideKnowledgeBaseSync([changed(60)], job(30), now)).toEqual({ sync: false, reason: "no_changes" });
    expect(decideKnowledgeBaseSync([changed(10)], job(30), now)).toEqual({ sync: true, reason: "cases_changed" });
    expect(decideKnowledgeBaseSync([{ case_id: "a", graphic_generated_at: new Date(now - 5 * 60_000).toISOString() }], job(30), now).sync).toBe(true);
  });
  it("refreshes once a day even without visible changes", () => {
    const old = { status: "COMPLETE", startedAt: new Date(now - KNOWLEDGE_BASE_FORCE_SYNC_MS) };
    expect(decideKnowledgeBaseSync([changed(48 * 60)], old, now)).toEqual({ sync: true, reason: "daily_refresh" });
  });
});
