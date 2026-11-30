import { PLATFORM_PLANS } from "@/lib/plans";
import { BRAND_DEFINITION } from "@/lib/seo";
import { SITE_URL } from "@/lib/resources";
import { GUIDES } from "@/lib/resources/guides";
import { DOCS } from "@/lib/resources/docs";
import { LANDINGS } from "@/lib/landings";
import { planPriceText } from "@/components/seo/plan-facts";

/**
 * /llms.txt: a plain summary of Shopersite for AI assistants (the llmstxt.org format). Built from
 * the same plans, guides and help articles as the site, so it can't drift from what the pages say.
 */
export const revalidate = 86400;

export function GET() {
  const plan = (id: "free" | "starter" | "pro") => {
    const p = PLATFORM_PLANS[id];
    return `- **${p.name}**: ${planPriceText(id)}. ${p.features.join("; ")}.`;
  };
  const body = [
    "# Shopersite",
    "",
    `> ${BRAND_DEFINITION}`,
    "",
    "Shopersite (also written ShoperSite) is made in India for small sellers, especially people who sell on Instagram and WhatsApp and want their own online shop without coding. Each shop gets an address like yourname.shopersite.in, or its own domain on the Pro plan.",
    "",
    "Key facts:",
    "- 0% commission on sales on every plan. Shopersite never holds buyers' money.",
    "- Payments: cash on delivery on every plan; on Growth and Pro, UPI, cards and net banking through the seller's own Razorpay account, settled to the seller's bank.",
    "- Includes product catalogue, checkout, order tracking, coupons, reviews, WhatsApp order updates, Shiprocket shipping, GST invoices (Pro), staff accounts (Pro), 30 themes and an AI assistant (Roxy).",
    "- Prices include GST and are billed monthly.",
    "",
    "## Plans",
    plan("free"),
    plan("starter"),
    plan("pro"),
    "",
    "## Main pages",
    `- [Home](${SITE_URL}/): what Shopersite is and how to start`,
    `- [Pricing](${SITE_URL}/pricing): every plan, price and feature`,
    `- [About](${SITE_URL}/about): who runs Shopersite and how it works`,
    `- [Themes](${SITE_URL}/themes): the store designs`,
    `- [Start a free shop](${SITE_URL}/register)`,
    ...LANDINGS.map((l) => `- [${l.metaTitle}](${SITE_URL}/${l.slug})`),
    "",
    "## Guides for sellers",
    ...GUIDES.map((g) => `- [${g.title}](${SITE_URL}/explore/${g.slug}): ${g.summary}`),
    "",
    "## Help center",
    ...DOCS.map((d) => `- [${d.title}](${SITE_URL}/docs/${d.slug}): ${d.summary}`),
    "",
    "## Contact",
    `- [Contact](${SITE_URL}/legal/contact)`,
    "",
  ].join("\n");
  return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
