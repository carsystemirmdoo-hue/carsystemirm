/**
 * Skripta koja PRE prvog prikaza početne strane uključi sezonski sloj Carsystem slajda
 * (atribut `data-home-season` na <html>, vidi HomeCampaignCarousel.module.css).
 *
 * Isto pravilo kao `useSeasonalCampaign`: datum u Europe/Belgrade iz sata posetioca, prozor iz
 * `seasonalCampaigns.config.mjs` (`homeSlideWindow`, inače `window`), ručni prekidač `NEXT_PUBLIC_SEASONAL_CAMPAIGNS` i preview
 * (`?sezona=`, `?sezona-datum=`) samo kada je dozvoljen. Stranica je statička, pa se sezona
 * sama pali i gasi bez novog deploya.
 */
import { parseSeasonalMode, SEASONAL_MODE_AUTO, SEASONAL_MODE_OFF } from "./seasonalCalendar.mjs";

/** Kampanja koju početna strana prikazuje slikom na prvom slajdu. */
export const HOME_SEASON_CAMPAIGN_ID = "nova-godina";

/**
 * @param {{ campaigns: readonly import("./seasonalCalendar.mjs").SeasonalCampaign[], siteMode?: string, previewAllowed: boolean }} input
 * @returns {string} JavaScript za inline <script>; prazan ako kampanje nema ili ima drugačiji prozor.
 */
export function homeSeasonBootScript({ campaigns, siteMode, previewAllowed }) {
  const campaign = campaigns.find((c) => c.id === HOME_SEASON_CAMPAIGN_ID);
  if (!campaign || campaign.window.type !== "fixed") return "";
  const mode = parseSeasonalMode(siteMode, campaigns);
  const config = {
    id: campaign.id,
    enabled: campaign.enabled !== false,
    start: (campaign.homeSlideWindow ?? campaign.window).start,
    end: (campaign.homeSlideWindow ?? campaign.window).end,
    mode,
    auto: SEASONAL_MODE_AUTO,
    off: SEASONAL_MODE_OFF,
    offValues: ["off", "0", "false", "iskljuceno", "isključeno"],
    ids: campaigns.map((c) => c.id),
    preview: previewAllowed,
  };
  return `(function(){try{var c=${JSON.stringify(config)};var mode=c.mode;var md=null;
if(c.preview){var q=new URLSearchParams(location.search);var pm=(q.get("sezona")||"").trim().toLowerCase();
if(pm){mode=c.offValues.indexOf(pm)>=0?c.off:(c.ids.indexOf(pm)>=0?pm:c.auto);}
var pd=q.get("sezona-datum")||"";if(/^\\d{4}-\\d{2}-\\d{2}$/.test(pd))md=pd.slice(5);}
if(mode===c.off)return;
if(!md){var p=new Intl.DateTimeFormat("en-GB",{timeZone:"Europe/Belgrade",month:"2-digit",day:"2-digit"}).formatToParts(new Date());var m="",d="";
for(var i=0;i<p.length;i++){if(p[i].type==="month")m=p[i].value;if(p[i].type==="day")d=p[i].value;}md=m+"-"+d;}
var inside=c.start<=c.end?(md>=c.start&&md<=c.end):(md>=c.start||md<=c.end);
var on=mode===c.id||(mode===c.auto&&c.enabled&&inside);
if(on)document.documentElement.setAttribute("data-home-season",c.id);}catch(e){}})();`;
}
