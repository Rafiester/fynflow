"use client";

import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/controls";
import {
  APPROVAL_BADGE_META,
  evaluateCampaignEligibility,
} from "./eligibility";
import type { PushCampaign } from "./model";

export function CampaignApprovalBadge({
  campaign,
  showTooltip = true,
}: {
  campaign: PushCampaign;
  showTooltip?: boolean;
}) {
  const eligibility = evaluateCampaignEligibility(campaign, {
    requireFingerprintMatch: false,
  });
  const meta = APPROVAL_BADGE_META[eligibility.approvalBadge];
  const approvalIssues = eligibility.issues.filter(
    (i) => i.field === "approval" || i.field === "imageAssetId",
  );

  const badge = <Badge variant={meta.variant}>{meta.label}</Badge>;
  if (!showTooltip) return badge;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{badge}</span>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs space-y-1 text-xs">
        <p className="font-medium">{meta.description}</p>
        {approvalIssues.length > 0 ? (
          <ul className="list-disc space-y-0.5 pl-3.5 text-support opacity-90">
            {approvalIssues.map((issue, idx) => (
              <li key={`${issue.code}-${idx}`}>{issue.message}</li>
            ))}
          </ul>
        ) : null}
      </TooltipContent>
    </Tooltip>
  );
}
