import { handle } from "@/lib/server/api-error";
import { storeForHost } from "@/lib/server/domain-service";
import { getStoreDoc } from "@/lib/server/firebase-admin";
import { storeHas } from "@/lib/server/plan-access";

/**
 * GET ?host=: which store a custom domain belongs to. Public (used by middleware); cached briefly.
 * `ended` means the shop's plan no longer includes its own domain: visitors go to its shopersite.in address.
 */
export async function GET(req: Request) {
  return handle(async () => {
    const host = (new URL(req.url).searchParams.get("host") || "").slice(0, 260);
    const subdomain = host ? await storeForHost(host).catch(() => null) : null;
    let ended = false;
    if (subdomain) {
      // if the plan can't be read, the shop keeps opening on its domain
      const store = await getStoreDoc(subdomain).catch(() => null);
      if (store) ended = !(await storeHas(store, "customDomain"));
    }
    return Response.json({ subdomain, ended }, { headers: { "Cache-Control": "public, s-maxage=120, stale-while-revalidate=600" } });
  });
}
