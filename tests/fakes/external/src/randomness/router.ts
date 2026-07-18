import { Router } from "express";
import {
  isRandomnessScenarioName,
  type RandomnessScenarioStore,
} from "./scenario-store.js";

export function createRandomnessRouter(store: RandomnessScenarioStore): Router {
  const router = Router();

  router.get("/randomness/__test/state", (_request, response) => {
    response.status(200).json(store.snapshot());
  });

  router.put("/randomness/__test/scenario", (request, response) => {
    if (!isRandomnessScenarioName(request.body?.scenario)) {
      response.status(400).json({ error: "invalid_randomness_scenario" });
      return;
    }

    store.reset(request.body.scenario);
    response.status(200).json(store.snapshot());
  });

  router.delete("/randomness/__test/state", (_request, response) => {
    store.reset();
    response.status(204).end();
  });

  return router;
}
