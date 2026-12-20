import { allowsLocalMailjet } from "@/services/mailjet/local-access";

// Reuses the strict development-only loopback guard without weakening restrictions.
export function allowsLocalObjectStorage(
  requestHeaders: Pick<Headers, "get">,
): boolean {
  return allowsLocalMailjet(requestHeaders);
}
