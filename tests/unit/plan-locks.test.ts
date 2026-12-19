/** Paid things are refused by the server, not only hidden in the dashboard. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));
import { createFakeFirestore } from "../helpers/fake-firestore";
const fake = createFakeFirestore();
const docs = fake.docs;
const { effectivePlan } = await import("@/lib/subscription");
vi.mock("@/lib/server/firebase-admin", () => {
  const getStoreDoc = async (sub: string) => {
    const d = fake.clone(docs.get(`stores/${sub}`)) as never;
    return d ? effectivePlan(d) : null;
  };
  return { adminDb: () => fake.db, getStoreDoc, requireStoreOwner: async (_: Request, sub: string) => ({ store: await getStoreDoc(sub), uid: "owner1" }) };
});

const { switchTheme } = await import("@/lib/server/billing-service");
const { GET: resolve } = await import("@/app/api/domains/resolve/route");
const { GET: abandoned } = await import("@/app/api/checkout/abandoned/route");
const { shopOrigin } = await import("@/lib/server/shop-seo");

const FUTURE = new Date(Date.now() + 86_400_000 * 20).toISOString();
const PAST = new Date(Date.now() - 86_400_000).toISOString();
const seed = (over: Record<string, unknown> = {}) => {
  docs.clear();
  docs.set("stores/lume", { id: "s", subdomain: "lume", name: "Lume", planId: "free", activeThemeSlug: "classic-bloom", products: [], ...over });
  docs.set("stores/lume/private/data", {});
  docs.set("custom_domains/www.brand.com", { subdomain: "lume" });
};
const live = () => docs.get("stores/lume") as { activeThemeSlug: string; planThemes?: string[] };
beforeEach(() => seed());

describe("switching themes on the server", () => {
  it("refuses a Growth or Pro theme on Free", async () => {
    await expect(switchTheme("lume", "theme03")).rejects.toThrow(/isn't included/);
    await expect(switchTheme("lume", "theme20")).rejects.toThrow(/isn't included/);
    expect(live().activeThemeSlug).toBe("classic-bloom");
  });
  it("gives Growth its own themes but not Pro's", async () => {
    seed({ planId: "starter", planPaidUntil: FUTURE });
    await switchTheme("lume", "theme03");
    expect(live()).toMatchObject({ activeThemeSlug: "theme03", planThemes: ["theme03"] });
    await expect(switchTheme("lume", "theme20")).rejects.toThrow(/isn't included/);
  });
  it("gives Pro every theme, until the plan ends", async () => {
    seed({ planId: "pro", planPaidUntil: FUTURE });
    await switchTheme("lume", "theme20");
    expect(live().activeThemeSlug).toBe("theme20");
    seed({ planId: "pro", planPaidUntil: PAST });
    await expect(switchTheme("lume", "theme20")).rejects.toThrow(/isn't included/);
  });
  it("lets a shop keep a theme from before it was locked, and refuses made-up themes", async () => {
    seed({ activeThemeSlug: "theme29" });
    await switchTheme("lume", "theme29");
    expect(live().activeThemeSlug).toBe("theme29");
    await expect(switchTheme("lume", "nope")).rejects.toThrow(/not found/);
  });
});

describe("unfinished checkouts", () => {
  const ask = () => abandoned(new Request("https://x.test/api/checkout/abandoned?store=lume"));
  it("are refused on Free and after the plan ends", async () => {
    expect((await ask()).status).toBe(403);
    seed({ planId: "starter", planPaidUntil: PAST });
    expect((await ask()).status).toBe(403);
  });
  it("open on Growth", async () => {
    seed({ planId: "starter", planPaidUntil: FUTURE });
    expect((await ask()).status).toBe(200);
  });
});

describe("custom domains after Pro ends", () => {
  const ask = async (host: string) => (await resolve(new Request(`https://x.test/api/domains/resolve?host=${host}`))).json();
  it("says whether the plan still includes the domain", async () => {
    seed({ planId: "pro", planPaidUntil: FUTURE });
    expect(await ask("www.brand.com")).toEqual({ subdomain: "lume", ended: false });
    seed({ planId: "pro", planPaidUntil: PAST });
    expect(await ask("www.brand.com")).toEqual({ subdomain: "lume", ended: true });
    expect(await ask("www.other.com")).toEqual({ subdomain: null, ended: false });
  });
  it("sends buyers to the free address, keeping the page they asked for", async () => {
    const { default: middleware } = await import("@/middleware");
    const visit = (host: string, data: unknown) => {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json(data)));
      return middleware(new NextRequest(`https://${host}/products/tee?size=M`, { headers: { host } }));
    };
    const ended = await visit("www.ended.com", { subdomain: "lume", ended: true });
    expect(ended.status).toBe(307);
    expect(ended.headers.get("location")).toBe("https://lume.shopersite.in/products/tee?size=M");
    const paid = await visit("www.paid.com", { subdomain: "lume", ended: false });
    expect(paid.headers.get("location")).toBeNull();
    expect(paid.headers.get("x-middleware-rewrite")).toContain("/s/lume/products/tee");
    vi.unstubAllGlobals();
  });
  it("tells search engines the address that works", () => {
    expect(shopOrigin({ subdomain: "lume", customDomain: "www.brand.com", planId: "pro" })).toBe("https://www.brand.com");
    expect(shopOrigin({ subdomain: "lume", customDomain: "www.brand.com", planId: "free" })).toBe("https://lume.shopersite.in");
  });
});
