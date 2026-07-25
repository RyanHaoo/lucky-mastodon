import { Router } from "express";
import {
  isModelScenarioName,
  type ModelScenarioName,
  type ModelScenarioStore,
} from "./scenario-store.js";

const completeProposal = {
  title: { disposition: "explicit", value: "夏日抽奖" },
  deadline: {
    disposition: "explicit",
    value: "2026-08-01T20:00",
  },
  winnerCount: { disposition: "explicit", value: 3 },
  timezone: { disposition: "explicit", value: "Asia/Shanghai" },
  eligibilityRules: { disposition: "explicit", value: ["favorite"] },
};

const partialProposal = {
  title: { disposition: "explicit", value: "部分信息抽奖" },
  deadline: { disposition: "ambiguous", value: null },
  winnerCount: { disposition: "explicit", value: 2 },
  timezone: { disposition: "absent", value: null },
  eligibilityRules: { disposition: "absent", value: null },
};

const emptyProposal = {
  title: { disposition: "absent", value: null },
  deadline: { disposition: "absent", value: null },
  winnerCount: { disposition: "absent", value: null },
  timezone: { disposition: "absent", value: null },
  eligibilityRules: { disposition: "absent", value: null },
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCompatibleEnvelope(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (
    typeof value.model !== "string" ||
    value.model.length === 0 ||
    (value.stream !== undefined && value.stream !== false) ||
    "tools" in value ||
    "tool_choice" in value ||
    "media" in value ||
    !Array.isArray(value.messages)
  ) {
    return false;
  }

  const messages = value.messages;
  if (
    messages.length !== 2 ||
    !messages.every(
      (message) =>
        isRecord(message) &&
        (message.role === "system" || message.role === "user") &&
        typeof message.content === "string",
    )
  ) {
    return false;
  }
  const userMessage = messages.find(
    (message) => isRecord(message) && message.role === "user",
  );
  if (!isRecord(userMessage) || typeof userMessage.content !== "string") {
    return false;
  }
  if (
    (userMessage.content.match(/BEGIN_UNTRUSTED_/g) ?? []).length !== 2 ||
    !userMessage.content.includes("BEGIN_UNTRUSTED_CONTENT_WARNING") ||
    !userMessage.content.includes("END_UNTRUSTED_CONTENT_WARNING") ||
    !userMessage.content.includes("BEGIN_UNTRUSTED_VISIBLE_BODY") ||
    !userMessage.content.includes("END_UNTRUSTED_VISIBLE_BODY")
  ) {
    return false;
  }

  const responseFormat = value.response_format;
  return (
    isRecord(responseFormat) &&
    responseFormat.type === "json_schema" &&
    isRecord(responseFormat.json_schema) &&
    responseFormat.json_schema.strict === true
  );
}

function completionBody(scenario: ModelScenarioName) {
  const proposal =
    scenario === "partial"
      ? partialProposal
      : scenario === "empty"
        ? emptyProposal
        : completeProposal;
  const content =
    scenario === "malformed" ? "{not-valid-json" : JSON.stringify(proposal);

  return {
    id: "fake-model-completion-1",
    object: "chat.completion",
    created: 1_753_000_000,
    model: "fake-compatible-model",
    choices: [
      {
        index: 0,
        message: { role: "assistant", content },
        finish_reason: "stop",
      },
    ],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  };
}

function parseDelay(value: unknown): number | undefined {
  return typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 60_000
    ? value
    : undefined;
}

export function createModelRouter(store: ModelScenarioStore): Router {
  const router = Router();

  router.get("/model/__test/state", (_request, response) => {
    response.status(200).json(store.snapshot());
  });

  router.put("/model/__test/scenario", (request, response) => {
    if (!isModelScenarioName(request.body?.scenario)) {
      response.status(400).json({ error: "invalid_model_scenario" });
      return;
    }
    const delayMs = parseDelay(request.body?.delayMs ?? 0);
    if (delayMs === undefined) {
      response.status(400).json({ error: "invalid_model_delay" });
      return;
    }

    store.reset(request.body.scenario, delayMs);
    response.status(200).json(store.snapshot());
  });

  router.delete("/model/__test/state", (_request, response) => {
    store.reset();
    response.status(204).end();
  });

  router.post("/model/v1/chat/completions", async (request, response) => {
    if (
      !/^Bearer\s+\S+$/i.test(request.get("authorization") ?? "") ||
      !isCompatibleEnvelope(request.body)
    ) {
      store.recordInvalidEnvelope();
      response.status(400).json({ error: "invalid_model_envelope" });
      return;
    }

    store.recordRequest();
    const scenario = store.getScenario();
    if (scenario === "auth-failure") {
      response.status(401).json({ error: "invalid_api_key" });
      return;
    }
    if (scenario === "rate-limited") {
      response.status(429).json({ error: "rate_limited" });
      return;
    }
    if (scenario === "rejected") {
      response.status(400).json({ error: "unsupported_schema" });
      return;
    }
    if (scenario === "server-failure") {
      response.status(503).json({ error: "service_unavailable" });
      return;
    }
    if (scenario === "delayed") {
      await new Promise<void>((resolve) =>
        setTimeout(resolve, store.getDelayMs()),
      );
    }

    response.status(200).json(completionBody(scenario));
  });

  return router;
}
