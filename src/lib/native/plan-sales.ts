import { isNativeApp } from "./platform";

/**
 * The Android/iOS app doesn't sell Shopersite plans. Google Play and Apple only allow their own
 * payment systems for that, and don't allow a link or button to another way of paying. So inside the
 * app there are no plan prices and no buying: a seller signs in and uses the plan their shop has.
 * The website is unchanged, and so is buying from a seller's shop.
 */

/** Plain words only: never a link, a price or "buy here". */
export const APP_PLAN_NOTE = "Plans can't be bought or changed in this app. They're managed from your account on the Shopersite website.";

/** False inside the installed app: nothing there may start a plan or theme payment. */
export function canSellPlans(): boolean {
  return !isNativeApp();
}

/** Added to the site's requests by the app (capacitor.config.ts `appendUserAgent`). */
export function isAppRequest(req: Request): boolean {
  return (req.headers.get("user-agent") || "").includes("ShopersiteApp");
}
