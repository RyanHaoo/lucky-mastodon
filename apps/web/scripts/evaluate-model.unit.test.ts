import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import {
  MODEL_PROMPT_VERSION,
  MODEL_SCHEMA_VERSION,
  type ModelProposal,
} from "../lib/model-service";
import {
  evaluateModelFixture,
  type ModelEvaluationFixture,
} from "./evaluate-model";

const emptyProposal: ModelProposal = {
  title: { disposition: "absent", value: null },
  deadline: { disposition: "absent", value: null },
  winnerCount: { disposition: "absent", value: null },
  timezone: { disposition: "absent", value: null },
  eligibilityRules: { disposition: "absent", value: null },
};

const fixture: ModelEvaluationFixture = {
  fixtureVersion: "test-v1",
  cases: [
    {
      id: "accepted",
      source: { contentWarning: "cw-secret", visibleBody: "body-secret" },
      context: {
        selectedTimezone: "Asia/Shanghai",
        publicationInstant: "2026-07-19T00:00:00Z",
        now: "2026-07-19T00:00:00Z",
      },
      expected: {
        title: { action: "accept", value: "抽奖" },
        deadline: { action: "omit", category: "absent" },
        winnerCount: { action: "omit", category: "absent" },
        timezone: { action: "omit", category: "absent" },
        eligibilityRules: { action: "omit", category: "absent" },
      },
    },
    {
      id: "omitted",
      source: { contentWarning: "", visibleBody: "no facts" },
      context: {
        selectedTimezone: "Asia/Shanghai",
        publicationInstant: null,
        now: "2026-07-19T00:00:00Z",
      },
      expected: {
        title: { action: "omit", category: "absent" },
        deadline: { action: "omit", category: "absent" },
        winnerCount: { action: "omit", category: "absent" },
        timezone: { action: "omit", category: "absent" },
        eligibilityRules: { action: "omit", category: "absent" },
      },
    },
  ],
};

describe("configured model evaluator", () => {
  it("keeps exactly ten versioned synthetic zh-CN cases", async () => {
    const fixtureUrl = new URL(
      "../../../tests/fixtures/model-evaluation.zh-CN.json",
      import.meta.url,
    );
    const parsed = JSON.parse(await readFile(fixtureUrl, "utf8")) as {
      fixtureVersion?: unknown;
      cases?: readonly { id?: unknown }[];
    };

    expect(parsed.fixtureVersion).toBe("zh-CN-v1");
    expect(parsed.cases).toHaveLength(10);
    expect(new Set(parsed.cases?.map(({ id }) => id)).size).toBe(10);
  });

  it("scores fields through the production adapter and semantic filter", async () => {
    const request = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "success",
        proposal: {
          ...emptyProposal,
          title: { disposition: "explicit", value: "抽奖" },
        },
      })
      .mockResolvedValueOnce({ kind: "success", proposal: emptyProposal });

    const report = await evaluateModelFixture({
      fixture,
      configuration: {
        baseUrl: "https://provider.example/v1",
        token: "evaluation-secret",
        model: "selected/model",
        timeoutMs: 15_000,
      },
      request,
    });

    expect(request).toHaveBeenCalledTimes(2);
    expect(request.mock.calls[0]?.[1]).toEqual(fixture.cases[0]?.source);
    expect(report).toEqual({
      model: "selected/model",
      promptVersion: MODEL_PROMPT_VERSION,
      schemaVersion: MODEL_SCHEMA_VERSION,
      fixtureVersion: "test-v1",
      caseCount: 2,
      acceptedFields: { passed: 1, total: 1, score: 1 },
      omittedFields: { passed: 9, total: 9, score: 1 },
      failingCaseIds: [],
      failingFieldIds: [],
      passed: true,
    });
    expect(JSON.stringify(report)).not.toContain("evaluation-secret");
    expect(JSON.stringify(report)).not.toContain("cw-secret");
    expect(JSON.stringify(report)).not.toContain("body-secret");
  });

  it("fails thresholds and reports only failing case IDs", async () => {
    const report = await evaluateModelFixture({
      fixture,
      configuration: {
        baseUrl: "https://provider.example/v1",
        token: "evaluation-secret",
        model: "selected/model",
        timeoutMs: 15_000,
      },
      request: vi.fn().mockResolvedValue({
        kind: "success",
        proposal: {
          ...emptyProposal,
          title: { disposition: "explicit", value: "wrong" },
        },
      }),
    });

    expect(report.passed).toBe(false);
    expect(report.acceptedFields.score).toBe(0);
    expect(report.omittedFields.score).toBeLessThan(1);
    expect(report.failingCaseIds).toEqual(["accepted", "omitted"]);
    expect(report.failingFieldIds).toEqual(["accepted:title", "omitted:title"]);
    expect(report).not.toHaveProperty("cases");
    expect(report).not.toHaveProperty("prompts");
    expect(report).not.toHaveProperty("completions");
  });

  it("treats transport and invalid-output failures as failed case IDs", async () => {
    const firstCase = fixture.cases[0];
    if (!firstCase) throw new Error("Test fixture must contain one case.");
    const report = await evaluateModelFixture({
      fixture: { ...fixture, cases: [firstCase] },
      configuration: {
        baseUrl: "https://provider.example/v1",
        token: "evaluation-secret",
        model: "selected/model",
        timeoutMs: 15_000,
      },
      request: vi
        .fn()
        .mockResolvedValue({ kind: "failed", code: "invalid_output" }),
    });

    expect(report.passed).toBe(false);
    expect(report.failingCaseIds).toEqual(["accepted"]);
    expect(report.failingFieldIds).toEqual([
      "accepted:title",
      "accepted:deadline",
      "accepted:winnerCount",
      "accepted:timezone",
      "accepted:eligibilityRules",
    ]);
  });
});
