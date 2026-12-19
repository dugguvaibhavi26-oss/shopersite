import { z } from "zod";
import { ApiError, handle, rateLimit } from "@/lib/server/api-error";
import { requireStoreOwner } from "@/lib/server/firebase-admin";
import { switchTheme } from "@/lib/server/billing-service";

const Body = z.object({ store: z.string().min(1).max(63), themeSlug: z.string().min(1).max(80) });

/** POST {store, themeSlug}: makes a theme live. Owner only, and only a theme the shop's plan includes. */
export async function POST(req: Request) {
  return handle(async () => {
    rateLimit(req, "theme-switch", 60, 10 * 60_000);
    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, "Invalid request.");
    const { store } = await requireStoreOwner(req, parsed.data.store);
    return Response.json(await switchTheme(store.subdomain, parsed.data.themeSlug));
  });
}
