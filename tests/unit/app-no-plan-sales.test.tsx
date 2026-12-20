import React from "react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

/**
 * Google Play doesn't let the app sell plans through another payment system, or link to one.
 * Every dashboard page is opened here as the app sees it and checked for prices and buying.
 */
let search = new URLSearchParams();
const router = { push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() };
vi.mock("next/navigation", () => ({ useRouter: () => router, useSearchParams: () => search, usePathname: () => "/dashboard" }));
const user = { uid: "u1", email: "seller@example.com", displayName: "Asha", getIdToken: async () => "t" };
vi.mock("@/lib/auth-context", () => ({ useAuth: () => ({ user, loading: false, stores: [], signOut: vi.fn() }) }));

import { openDialog } from "@/components/native/native-bridge";
import RegisterPage from "@/app/register/page";
import DashboardPage from "@/app/dashboard/page";
import { LockedFeature } from "@/components/dashboard/locked-feature";
import { SiteFooter, SiteHeader } from "@/components/home/site-chrome";
import { startPlanSubscription } from "@/lib/billing/client";
import { appReplacementFor } from "@/lib/native/app-start";
import { APP_PLAN_NOTE, isAppRequest } from "@/lib/native/plan-sales";
import { storeService } from "@/lib/store-service";

const day = 24 * 3600 * 1000;
const base = {
  id: "s1", subdomain: "asha", name: "Asha Shop", ownerId: "u1", ownerEmail: "seller@example.com", tagline: "", category: "Fashion",
  planId: "free", activeThemeSlug: "classic-bloom", storeStatus: "live", products: [], orders: [], customers: [], categories: [], reviews: [],
  discounts: [], banners: [], subscribers: [], subscriptionHistory: [], pluginsConfig: {}, paymentConfig: {}, createdAt: new Date().toISOString(),
};
const paid = { id: "h1", planId: "starter", planName: "Growth", billingCycle: "monthly", amountFormatted: "₹199.00", amount: 19900, status: "verified", referenceId: "R1", createdAt: new Date().toISOString(), verifiedAt: new Date().toISOString(), seenBySeller: true };
const shops = {
  free: base,
  "ending soon": { ...base, planId: "starter", planPaidUntil: new Date(Date.now() + 2 * day).toISOString(), subscriptionHistory: [paid] },
  ended: { ...base, expiredPlanId: "starter", planPaidUntil: new Date(Date.now() - 2 * day).toISOString(), activeThemeSlug: "lume", subscriptionHistory: [paid] },
};
const TABS = ["overview", "products", "orders", "discounts", "reviews", "staff", "workplace", "themes", "billing", "settings", "plugins", "notifications", "profile", "customers", "analytics"];
const SELLING = /₹\s?(199|299|599)(?!\d)|\/mo\b|Try Growth free|See plans|Compare plans|Upgrade|See the Pro plan|Unlock with|Renew(?!s)|Resume subscription|Start (1 month|\d+ days?) free|Get (Growth|Pro)\b/;

const asApp = (on: boolean) => {
  (window as unknown as { Capacitor?: unknown }).Capacitor = on ? { isNativePlatform: () => true, getPlatform: () => "android" } : undefined;
};

async function open(shop: unknown, tab: string) {
  search = new URLSearchParams({ store: "asha", tab });
  vi.spyOn(storeService, "getStore").mockReturnValue(shop as never);
  vi.spyOn(storeService, "getUserStores").mockReturnValue([shop] as never);
  const view = render(<DashboardPage />);
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
  return view.container.ownerDocument.body.textContent || "";
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 200 })));
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  const Obs = class { observe() {} unobserve() {} disconnect() {} takeRecords() { return []; } };
  vi.stubGlobal("IntersectionObserver", Obs);
  vi.stubGlobal("ResizeObserver", Obs);
  Element.prototype.scrollTo = (() => {}) as never;
  window.scrollTo = (() => {}) as never;
});
afterEach(() => {
  cleanup();
  asApp(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("dashboard inside the app", () => {
  for (const [name, shop] of Object.entries(shops)) {
    it(`shows no plan price or buying on any page (${name} plan)`, async () => {
      asApp(true);
      const hits: string[] = [];
      const check = (where: string) => {
        const text = document.body.textContent || "";
        for (const m of text.matchAll(new RegExp(SELLING, "g"))) hits.push(`${where}: ${text.slice(Math.max(0, m.index - 60), m.index + 60)}`);
      };
      const press = async (el: Element) => { await act(async () => { fireEvent.click(el); await new Promise((r) => setTimeout(r, 10)); }); };
      for (const tab of TABS) {
        expect(await open(shop, tab), tab).toContain("Asha Shop");
        check(tab);
        if (tab === "settings") {
          const labels = [...document.querySelectorAll("aside[aria-label=Settings] button")].map((b) => b.textContent);
          expect(labels.length).toBeGreaterThan(8);
          for (const label of labels) {
            const b = [...document.querySelectorAll("aside[aria-label=Settings] button")].find((x) => x.textContent === label);
            if (b) await press(b);
            check(`settings / ${label}`);
          }
        }
        if (tab === "plugins") {
          const ids = [...document.querySelectorAll("[data-tour^=plugin-]")].map((b) => b.getAttribute("data-tour"));
          expect(ids.length).toBeGreaterThan(2);
          for (const id of ids) {
            cleanup();
            await open(shop, tab);
            await press(document.querySelector(`[data-tour=${id}]`)!);
            check(`plugins / ${id}`);
          }
        }
        cleanup();
      }
      expect(hits).toEqual([]);
    }, 60000);
  }

  it("says where plans are managed, and still lets a subscriber cancel", async () => {
    asApp(true);
    const text = await open({ ...shops["ending soon"], planPaidUntil: new Date(Date.now() + 25 * day).toISOString() }, "billing");
    expect(text).toContain(APP_PLAN_NOTE);
    expect(text).toContain("Growth");
    expect(text).toContain("Cancel subscription");
  });

  it("ignores a payment link opened in the app", async () => {
    asApp(true);
    await expect(startPlanSubscription("asha", "pro")).rejects.toThrow(/can't be bought/);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("dashboard on the website", () => {
  it("still sells plans", async () => {
    const text = await open(shops.free, "billing");
    expect(text).toMatch(/₹199/);
    expect(text).toMatch(/₹599/);
    expect(text).not.toContain(APP_PLAN_NOTE);
    cleanup();
    expect(await open(shops.ended, "billing")).toContain("Renew Growth");
  });
});

describe("other screens", () => {
  const locked = <LockedFeature title="T" text="x" planLabel="Pro plan" perks={[]} preview={null} ctaLabel="Unlock with Pro" onUpgrade={() => {}} />;
  it("swaps the upgrade button for a note without a link", () => {
    expect(render(locked).container.textContent).toContain("Unlock with Pro");
    cleanup();
    asApp(true);
    const { container } = render(locked);
    expect(container.textContent).not.toContain("Unlock with Pro");
    expect(container.textContent).toContain(APP_PLAN_NOTE);
    expect(container.querySelector("a,button")).toBeNull();
  });
  it("drops the website menu and footer, and keeps price pages out of the app", () => {
    asApp(true);
    const { container } = render(<><SiteHeader user onSignOut={() => {}} /><SiteFooter /></>);
    expect(container.querySelectorAll("a")).toHaveLength(0);
    expect(container.textContent).toContain("Back");
    expect(appReplacementFor("/pricing")).toBe("/app");
    expect(appReplacementFor("/themes")).toBe("/dashboard?tab=themes");
  });
  it("recognises the app's requests by the name the app sends", () => {
    expect(readFileSync("capacitor.config.ts", "utf8")).toContain('appendUserAgent: "ShopersiteApp"');
    expect(isAppRequest(new Request("https://x.test", { headers: { "user-agent": "Mozilla ShopersiteApp" } }))).toBe(true);
    expect(isAppRequest(new Request("https://x.test", { headers: { "user-agent": "Mozilla" } }))).toBe(false);
  });
});

describe("sign-up", () => {
  async function toLastStep() {
    search = new URLSearchParams({ plan: "pro" }); // a plan picked on the website
    vi.spyOn(storeService, "getStore").mockReturnValue(null as never);
    vi.spyOn(storeService, "getUserStores").mockReturnValue([]);
    render(<RegisterPage />);
    const fill = ["Asha Shop", "ashashop"];
    for (let i = 0; i < 4; i++) {
      document.querySelectorAll("form input:not([type=checkbox]):not([type=radio])").forEach((el, n) => {
        const value = i === 0 ? fill[n] : i === 3 ? ["Asha Rao", "9876543210"][n] : undefined;
        if (value) fireEvent.change(el, { target: { value } });
      });
      await act(async () => { fireEvent.submit(document.querySelector("form")!); await new Promise((r) => setTimeout(r, 10)); });
    }
    return document.querySelector("form")!.textContent || "";
  }
  it("offers only the Free plan in the app", async () => {
    asApp(true);
    const text = await toLastStep();
    expect(text).toContain("Ready to launch.");
    expect(text).toContain("Launch my store");
    expect(document.querySelector("[role=radiogroup]")!.className).toBe("hidden");
    expect(text).not.toMatch(/Launch & get|first 2 mo|subscribe/);
  });
  it("still offers every plan on the website", async () => {
    const text = await toLastStep();
    expect(text).toContain("Choose your plan.");
    expect(text).toContain("Launch & get Pro");
  });
});

describe("back button on the dashboard", () => {
  it("finds no open dialog on any page, so back moves between pages", async () => {
    asApp(true);
    for (const tab of TABS) {
      await open(shops.free, tab);
      expect(openDialog(), tab).toBeNull();
      cleanup();
    }
  }, 60000);
});
