import type { Metadata } from "next";
import { WebsitePricingCalculator } from "@/features/pricing/website-pricing-calculator";

export const metadata: Metadata = {
  title: "Website Pricing Calculator",
};

export default function WebsitePricingCalculatorPage() {
  return <WebsitePricingCalculator />;
}
