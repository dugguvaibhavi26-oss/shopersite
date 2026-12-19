// @vitest-environment jsdom
import * as React from "react";
import { describe, it, expect, beforeAll } from "vitest";
import { createRoot } from "react-dom/client";
import { act } from "react";
import { SiteProvider, useSite } from "@/components/storefront/site/context";
import { getDefaultSiteContent, resolveSiteContent, resolveSitePhotos, savePhotos, SITE_SECTION_TYPES, type SiteContent } from "@/lib/site-content";
import type { StoreData } from "@/lib/store-service";

const THEME = "classic-bloom";
const PHOTO = "https://example.com/mine.jpg";
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

/** The theme's first changeable photo. */
function firstPhoto(c: SiteContent) {
  for (const s of c.sections) {
    const f = SITE_SECTION_TYPES[s.type].fields.find((x) => x.kind === "image" && !x.design);
    if (f) return { id: s.id, key: f.key };
  }
  throw new Error("no photo in theme");
}
const at = (c: SiteContent, id: string) => c.sections.find((s) => s.id === id)!;

/** A Growth shop's work: own photo, own words, own colour, one section removed. */
function growthWork() {
  const c = copy(getDefaultSiteContent(THEME, "Shop"));
  const p = firstPhoto(c);
  at(c, p.id).settings[p.key] = PHOTO;
  at(c, p.id).settings.heading = "My own heading";
  c.announcement = "My announcement";
  c.settings.accent = "#123456";
  const gone = c.sections.filter((s) => s.id !== p.id).pop()!.id;
  c.sections = c.sections.filter((s) => s.id !== gone).reverse();
  return { c, p };
}

describe("Photos-only editing on Free", () => {
  it("shows the shop's photos and nothing else it changed", () => {
    const { c, p } = growthWork();
    const base = resolveSiteContent(undefined, THEME, "Shop");
    const shown = resolveSitePhotos(c, THEME, "Shop");
    expect(at(shown, p.id).settings[p.key]).toBe(PHOTO);
    const back = copy(shown);
    at(back, p.id).settings[p.key] = at(base, p.id).settings[p.key];
    expect(back).toEqual(copy(base));
  });

  it("falls back to the theme's photos for missing or broken saved content", () => {
    const base = copy(resolveSiteContent(undefined, THEME, "Shop"));
    for (const bad of [undefined, null, "x", [], { sections: "x" }, { sections: [null, { type: "nope" }] }]) expect(copy(resolveSitePhotos(bad, THEME, "Shop"))).toEqual(base);
  });

  it("keeps words and sections written on a paid plan when a photo is saved", () => {
    const { c, p } = growthWork();
    const edited = resolveSitePhotos(c, THEME, "Shop");
    at(edited, p.id).settings[p.key] = "https://example.com/new.jpg";
    const saved = savePhotos(c, edited, THEME, "Shop");
    expect(at(saved, p.id).settings[p.key]).toBe("https://example.com/new.jpg");
    expect(at(saved, p.id).settings.heading).toBe("My own heading");
    expect(saved.announcement).toBe("My announcement");
    expect(saved.settings.accent).toBe("#123456");
    expect(saved.sections.map((s) => s.id)).toEqual(c.sections.map((s) => s.id));
  });

  it("keeps a new photo for a section the shop had removed", () => {
    const { c, p } = growthWork();
    c.sections = c.sections.filter((s) => s.id !== p.id);
    const edited = resolveSitePhotos(c, THEME, "Shop");
    at(edited, p.id).settings[p.key] = PHOTO;
    const saved = savePhotos(c, edited, THEME, "Shop");
    expect(at(saved, p.id).hidden).toBe(true);
    expect(at(resolveSitePhotos(saved, THEME, "Shop"), p.id).settings[p.key]).toBe(PHOTO);
  });
});

describe("What the live shop draws", () => {
  beforeAll(() => {
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  });
  async function draw(planId: string, theme: string, themeContent: Record<string, unknown>, extra = {}) {
    let seen!: SiteContent;
    const Probe = () => ((seen = useSite().content), null);
    const store = { subdomain: "shop", name: "Shop", planId, activeThemeSlug: THEME, products: [], categories: [], themeContent, ...extra } as unknown as StoreData;
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<SiteProvider store={store} base="" theme={theme} draft={null} editing={false} previewQuery=""><Probe /></SiteProvider>));
    await act(async () => root.unmount());
    return seen;
  }

  it("draws a Free shop's photo but not its paid edits", async () => {
    const { c, p } = growthWork();
    const free = await draw("free", THEME, { [THEME]: c });
    expect(at(free, p.id).settings[p.key]).toBe(PHOTO);
    expect(at(free, p.id).settings.heading).not.toBe("My own heading");
    expect(free.announcement).not.toBe("My announcement");
    const ended = await draw("starter", THEME, { [THEME]: c }, { planPaidUntil: "2020-01-01T00:00:00.000Z" });
    expect(copy(ended)).toEqual(copy(free));
  });

  it("draws every edit on Growth", async () => {
    const { c, p } = growthWork();
    const paid = await draw("starter", THEME, { [THEME]: c }, { planPaidUntil: "2999-01-01T00:00:00.000Z" });
    expect(at(paid, p.id).settings.heading).toBe("My own heading");
    expect(paid.announcement).toBe("My announcement");
  });

  it("ignores saved edits for a theme the shop can't use", async () => {
    const c = copy(getDefaultSiteContent("theme20", "Shop"));
    const p = firstPhoto(c);
    at(c, p.id).settings[p.key] = PHOTO;
    expect(at(await draw("free", "theme20", { theme20: c }), p.id).settings[p.key]).not.toBe(PHOTO);
  });
});
