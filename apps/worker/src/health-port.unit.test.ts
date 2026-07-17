import { describe, expect, it } from "vitest";
import { parseWorkerHealthPort } from "./health-port.js";

describe("parseWorkerHealthPort", () => {
  it("uses the Worker default when the variable is absent", () => {
    expect(parseWorkerHealthPort()).toBe(3001);
  });

  it("accepts a valid TCP port", () => {
    expect(parseWorkerHealthPort("8080")).toBe(8080);
  });

  it.each(["", "0", "65536", "1.5", "3001extra", "not-a-port"])(
    "rejects invalid value %j",
    (value) => {
      expect(() => parseWorkerHealthPort(value)).toThrow(
        "WORKER_HEALTH_PORT must be a valid TCP port.",
      );
    },
  );
});
