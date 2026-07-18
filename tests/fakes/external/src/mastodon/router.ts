import { Router } from "express";
import {
  isMastodonScenarioName,
  type MastodonScenarioStore,
} from "./scenario-store.js";

export function createMastodonRouter(store: MastodonScenarioStore): Router {
  const router = Router();

  router.get("/mastodon/__test/state", (_request, response) => {
    response.status(200).json(store.snapshot());
  });

  router.put("/mastodon/__test/scenario", (request, response) => {
    if (!isMastodonScenarioName(request.body?.scenario)) {
      response.status(400).json({ error: "invalid_mastodon_scenario" });
      return;
    }

    store.reset(request.body.scenario);
    response.status(200).json(store.snapshot());
  });

  router.delete("/mastodon/__test/state", (_request, response) => {
    store.reset();
    response.status(204).end();
  });

  return router;
}
