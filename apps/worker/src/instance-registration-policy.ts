import { createHash } from "node:crypto";

export const CONFIGURED_INSTANCE_REGISTRATION_VERSION =
  "instance-connection-v2";
export const DYNAMIC_INSTANCE_REGISTRATION_VERSION = "instance-connection-v1";

export function createInstanceRegistrationKey(input: {
  origin: string;
  credentialSource: "configured" | "dynamic";
  redirectUri: string;
  scopes: readonly string[];
  registrationVersion: string;
}): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        origin: input.origin,
        credentialSource: input.credentialSource,
        redirectUri: input.redirectUri,
        scopes: input.scopes,
        registrationVersion: input.registrationVersion,
      }),
    )
    .digest("hex");
}
