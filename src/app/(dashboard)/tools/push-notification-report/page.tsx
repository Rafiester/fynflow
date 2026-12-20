import { redirect } from "next/navigation";

export default async function PushNotificationReportRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const incoming = await searchParams;
  const next = new URLSearchParams();
  next.set("tab", "report");

  for (const [key, value] of Object.entries(incoming)) {
    if (key === "tab" || value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) next.append(key, item);
    } else {
      next.set(key, value);
    }
  }

  redirect(`/tools/push-notification?${next.toString()}`);
}
