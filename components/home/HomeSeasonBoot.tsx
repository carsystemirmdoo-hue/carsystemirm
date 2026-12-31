import { homeSeasonBootScript } from "@/lib/seasonal/homeSeasonBoot.mjs";
import { seasonalCampaigns } from "@/lib/seasonal/seasonalCampaigns.config.mjs";

/** Isti prekidači kao `useSeasonalCampaign` (doslovno `process.env.NEXT_PUBLIC_…`, ugrađuje ih build). */
const SCRIPT = homeSeasonBootScript({
  campaigns: seasonalCampaigns,
  siteMode: process.env.NEXT_PUBLIC_SEASONAL_CAMPAIGNS,
  previewAllowed: process.env.NODE_ENV !== "production" || process.env.NEXT_PUBLIC_SEASONAL_PREVIEW === "1",
});

/** Inline skript pre početne strane: uključuje novogodišnji prvi slajd pre prvog prikaza. */
export function HomeSeasonBoot() {
  return SCRIPT ? <script dangerouslySetInnerHTML={{ __html: SCRIPT }} /> : null;
}
