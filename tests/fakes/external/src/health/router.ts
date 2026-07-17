import { Router } from "express";

export function createHealthRouter(): Router {
  const router = Router();

  router.get("/health/live", (_request, response) => {
    response.status(200).json({ service: "external-fakes", status: "ok" });
  });

  return router;
}
