import { Router } from "express";
import {
  isRandomnessScenarioName,
  type RandomnessScenarioStore,
} from "./scenario-store.js";

export function createRandomnessRouter(store: RandomnessScenarioStore): Router {
  const router = Router();

  router.get("/randomness/info", (_request, response) => {
    response.status(200).json(store.getChainInfo());
  });

  router.get("/randomness/public/latest", (_request, response) => {
    const beacon = store.getLatestBeacon();
    if (!beacon) {
      response.status(503).json({ error: "Service Unavailable" });
      return;
    }

    response.status(200).json(beacon);
  });

  router.get("/randomness/public/:round", (request, response) => {
    if (!/^\d+$/.test(request.params.round)) {
      response.status(400).json({ error: "invalid_round" });
      return;
    }

    const round = Number(request.params.round);
    const beacon = store.getBeacon(round);
    if (!beacon) {
      if (!store.isAvailable()) {
        response.status(503).json({ error: "Service Unavailable" });
        return;
      }

      response.status(404).json({ error: "round_not_found" });
      return;
    }

    response.status(200).json(beacon);
  });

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
