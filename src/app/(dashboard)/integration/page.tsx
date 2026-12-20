import type { Metadata } from "next";
import { headers } from "next/headers";
import { allowsLocalMailjet } from "@/services/mailjet/local-access";
import { allowsLocalObjectStorage } from "@/services/object-storage/local-access";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";
import { IntegrationCenter } from "@/features/integration/integration-center";

export const metadata: Metadata = {
  title: "Integration Center",
};

export default async function IntegrationPage() {
  const requestHeaders = await headers();
  return (
    <IntegrationCenter
      localMailjet={allowsLocalMailjet(requestHeaders)}
      localWebpushr={allowsLocalWebpushr(requestHeaders)}
      localObjectStorage={allowsLocalObjectStorage(requestHeaders)}
    />
  );
}
