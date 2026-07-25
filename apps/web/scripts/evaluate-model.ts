import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import {
  filterModelProposal,
  MODEL_PROMPT_VERSION,
  MODEL_SCHEMA_VERSION,
  type ModelProposalContext,
  type ModelProposalRequestResult,
  type ModelServiceRequestConfiguration,
  type ModelSourceText,
  requestModelProposal,
} from "../lib/model-service";
import { parseModelServiceConfiguration } from "../lib/model-service-config";

type EvaluationField =
  | "title"
  | "deadline"
  | "winnerCount"
  | "timezone"
  | "eligibilityRules";

export type EvaluationExpectation =
  | { readonly action: "accept"; readonly value: string | number | string[] }
  | {
      readonly action: "omit";
      readonly category: "absent" | "ambiguous" | "unsupported" | "invalid";
    };

export interface ModelEvaluationCase {
  readonly id: string;
  readonly source: ModelSourceText;
  readonly context: {
    readonly selectedTimezone: string;
    readonly publicationInstant: string | null;
    readonly now: string;
  };
  readonly expected: Readonly<Record<EvaluationField, EvaluationExpectation>>;
}

export interface ModelEvaluationFixture {
  readonly fixtureVersion: string;
  readonly cases: readonly ModelEvaluationCase[];
}

interface ScoreSummary {
  readonly passed: number;
  readonly total: number;
  readonly score: number;
}

export interface ModelEvaluationReport {
  readonly model: string;
  readonly promptVersion: string;
  readonly schemaVersion: string;
  readonly fixtureVersion: string;
  readonly caseCount: number;
  readonly acceptedFields: ScoreSummary;
  readonly omittedFields: ScoreSummary;
  readonly failingCaseIds: readonly string[];
  readonly failingFieldIds: readonly string[];
  readonly passed: boolean;
}

type RequestModelProposal = (
  configuration: ModelServiceRequestConfiguration,
  source: ModelSourceText,
  context: ModelProposalContext,
) => Promise<ModelProposalRequestResult>;

function scoreSummary(passed: number, total: number): ScoreSummary {
  return { passed, total, score: total === 0 ? 1 : passed / total };
}

function expectedValueMatches(
  actual: string | number | string[] | undefined,
  expected: string | number | string[],
) {
  return Array.isArray(actual) && Array.isArray(expected)
    ? actual.length === expected.length &&
        actual.every((value, index) => value === expected[index])
    : actual === expected;
}

export async function evaluateModelFixture(input: {
  readonly fixture: ModelEvaluationFixture;
  readonly configuration: ModelServiceRequestConfiguration;
  readonly request?: RequestModelProposal;
}): Promise<ModelEvaluationReport> {
  const request = input.request ?? requestModelProposal;
  let acceptedPassed = 0;
  let acceptedTotal = 0;
  let omittedPassed = 0;
  let omittedTotal = 0;
  const failingCaseIds: string[] = [];
  const failingFieldIds: string[] = [];

  for (const testCase of input.fixture.cases) {
    const result = await request(input.configuration, testCase.source, {
      publicationInstant: testCase.context.publicationInstant
        ? new Date(testCase.context.publicationInstant)
        : null,
      selectedTimezone: testCase.context.selectedTimezone,
      timezoneLocked: false,
    });
    const filtered =
      result.kind === "success"
        ? filterModelProposal(result.proposal, {
            selectedTimezone: testCase.context.selectedTimezone,
            now: new Date(testCase.context.now),
            source: testCase.source,
          })
        : undefined;
    let casePassed = result.kind === "success";

    for (const field of [
      "title",
      "deadline",
      "winnerCount",
      "timezone",
      "eligibilityRules",
    ] as const) {
      const expectation = testCase.expected[field];
      if (expectation.action === "accept") {
        acceptedTotal += 1;
        const passed =
          filtered !== undefined &&
          expectedValueMatches(filtered.proposals[field], expectation.value);
        if (passed) acceptedPassed += 1;
        else {
          casePassed = false;
          failingFieldIds.push(`${testCase.id}:${field}`);
        }
      } else {
        omittedTotal += 1;
        const passed =
          filtered !== undefined && filtered.proposals[field] === undefined;
        if (passed) omittedPassed += 1;
        else {
          casePassed = false;
          failingFieldIds.push(`${testCase.id}:${field}`);
        }
      }
    }

    if (!casePassed) failingCaseIds.push(testCase.id);
  }

  const acceptedFields = scoreSummary(acceptedPassed, acceptedTotal);
  const omittedFields = scoreSummary(omittedPassed, omittedTotal);
  return {
    model: input.configuration.model,
    promptVersion: MODEL_PROMPT_VERSION,
    schemaVersion: MODEL_SCHEMA_VERSION,
    fixtureVersion: input.fixture.fixtureVersion,
    caseCount: input.fixture.cases.length,
    acceptedFields,
    omittedFields,
    failingCaseIds,
    failingFieldIds,
    passed: acceptedFields.score >= 0.9 && omittedFields.score === 1,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function assertFixture(
  value: unknown,
): asserts value is ModelEvaluationFixture {
  if (
    !isRecord(value) ||
    typeof value.fixtureVersion !== "string" ||
    !Array.isArray(value.cases) ||
    value.cases.length !== 10
  ) {
    throw new TypeError(
      "Model evaluation fixture must contain exactly ten cases.",
    );
  }
  const caseIds = new Set<string>();
  for (const testCase of value.cases) {
    if (
      !isRecord(testCase) ||
      typeof testCase.id !== "string" ||
      testCase.id.length === 0 ||
      caseIds.has(testCase.id) ||
      !isRecord(testCase.source) ||
      typeof testCase.source.contentWarning !== "string" ||
      typeof testCase.source.visibleBody !== "string" ||
      !isRecord(testCase.context) ||
      typeof testCase.context.selectedTimezone !== "string" ||
      (testCase.context.publicationInstant !== null &&
        typeof testCase.context.publicationInstant !== "string") ||
      typeof testCase.context.now !== "string" ||
      !isRecord(testCase.expected)
    ) {
      throw new TypeError("Model evaluation fixture is invalid.");
    }
    caseIds.add(testCase.id);
  }
}

async function run(): Promise<void> {
  const configuration = parseModelServiceConfiguration(process.env);
  if (configuration.state !== "enabled") {
    console.error(
      JSON.stringify({
        event: "model_evaluation_unavailable",
        configurationState: configuration.state,
        ...(configuration.state === "invalid_configuration"
          ? { invalidFields: configuration.invalidFields }
          : {}),
      }),
    );
    process.exitCode = 2;
    return;
  }

  const fixtureUrl = new URL(
    "../../../tests/fixtures/model-evaluation.zh-CN.json",
    import.meta.url,
  );
  const parsedFixture: unknown = JSON.parse(await readFile(fixtureUrl, "utf8"));
  assertFixture(parsedFixture);

  const report = await evaluateModelFixture({
    fixture: parsedFixture,
    configuration: {
      baseUrl: configuration.baseUrl,
      token: configuration.token,
      model: configuration.model,
      timeoutMs: configuration.timeoutMs,
    },
  });
  console.info(JSON.stringify(report, null, 2));
  if (!report.passed) process.exitCode = 1;
}

const entryUrl = process.argv[1]
  ? pathToFileURL(process.argv[1]).href
  : undefined;
if (entryUrl === import.meta.url) {
  void run().catch(() => {
    console.error(JSON.stringify({ event: "model_evaluation_failed" }));
    process.exitCode = 2;
  });
}
