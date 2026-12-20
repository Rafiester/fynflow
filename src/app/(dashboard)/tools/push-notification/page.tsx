import type { Metadata } from "next";
import { headers } from "next/headers";
import { currentReportPeriod, periodSchema } from "@/features/push-notifications/model";
import {
  PushNotificationWorkspace,
  type PushNotificationTab,
} from "@/features/webpushr/campaigns/push-notification-workspace";
import { allowsLocalWebpushr } from "@/services/webpushr/local-access";

export const metadata: Metadata = { title: "Push Notification" };

export default async function PushNotificationPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; period?: string | string[] }>;
}) {
  const params = await searchParams;
  const rawTab = Array.isArray(params.tab) ? params.tab[0] : params.tab;
  const initialTab: PushNotificationTab =
    rawTab === "history" || rawTab === "report" || rawTab === "scheduler"
      ? rawTab
      : "scheduler";
  const rawPeriod = Array.isArray(params.period) ? params.period[0] : params.period;
  const parsedPeriod = periodSchema.safeParse(rawPeriod);
  const initialPeriod = parsedPeriod.success ? parsedPeriod.data : currentReportPeriod();

  return (
    <PushNotificationWorkspace
      initialTab={initialTab}
      initialPeriod={initialPeriod}
      localWebpushr={allowsLocalWebpushr(await headers())}
    />
  );
}
