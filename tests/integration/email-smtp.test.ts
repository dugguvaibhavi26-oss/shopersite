/**
 * The real nodemailer against a small mail server on this computer: what actually goes over the wire
 * for shop and platform emails. Nothing leaves the machine.
 */
import { createServer, type Server } from "node:net";
import type { AddressInfo } from "node:net";
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));
process.env.EMAIL_SECRET_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.NEXT_PUBLIC_APP_URL = "https://shopersite.in";

import { createFakeFirestore } from "../helpers/fake-firestore";
const fake = createFakeFirestore();
vi.mock("@/lib/server/firebase-admin", () => ({ adminDb: () => fake.db }));

const smtp = vi.hoisted(() => ({ port: 0, asked: [] as Record<string, unknown>[] }));
// the app's own settings, sent to the local server instead of Gmail
vi.mock("nodemailer", async (original) => {
  const real = (await original<typeof import("nodemailer")>()).default;
  return {
    default: {
      createTransport: (opts: Record<string, unknown>) => {
        smtp.asked.push(opts);
        return real.createTransport({ ...opts, host: "127.0.0.1", port: smtp.port, secure: false, ignoreTLS: true } as never);
      },
    },
  };
});

import * as email from "@/lib/server/email-service";
import { sendPlatformMail } from "@/lib/server/platform-mail";
import { readStore } from "@/lib/server/store-data";

type Mail = { login: string; from: string; to: string[]; raw: string };
const mails: Mail[] = [];
let refuse: "" | "login" | "limit" = "";
let server: Server;

beforeAll(async () => {
  server = createServer((sock) => {
    let buf = "";
    let data = false;
    let login = "";
    let mail: Mail = { login: "", from: "", to: [], raw: "" };
    const say = (s: string) => sock.write(`${s}\r\n`);
    sock.on("error", () => {});
    say("220 local ready");
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      for (;;) {
        const end = buf.indexOf(data ? "\r\n.\r\n" : "\r\n");
        if (end < 0) return;
        const line = buf.slice(0, end);
        buf = buf.slice(end + (data ? 5 : 2));
        if (data) {
          data = false;
          mails.push({ ...mail, login, raw: line.replace(/^\.\./gm, ".") });
          say("250 saved");
        } else if (/^EHLO/i.test(line)) sock.write("250-local\r\n250 AUTH PLAIN\r\n");
        else if (/^AUTH PLAIN/i.test(line)) {
          login = Buffer.from(line.split(" ")[2] || "", "base64").toString().split("\0").slice(1).join(":");
          say(refuse === "login" ? "535 5.7.8 Username and Password not accepted" : "235 ok");
        } else if (/^MAIL FROM/i.test(line)) {
          mail = { login, from: /<(.*?)>/.exec(line)![1], to: [], raw: "" };
          say(refuse === "limit" ? "550 5.4.5 Daily user sending limit exceeded" : "250 ok");
        } else if (/^RCPT TO/i.test(line)) {
          mail.to.push(/<(.*?)>/.exec(line)![1]);
          say("250 ok");
        } else if (/^DATA/i.test(line)) {
          data = true;
          say("354 go");
        } else if (/^QUIT/i.test(line)) {
          say("221 bye");
          sock.end();
        } else say("250 ok");
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  smtp.port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>((r) => void server.close(() => r())));

const qp = (s: string) => Buffer.from(s.replace(/=\r\n/g, "").replace(/=([0-9A-F]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), "latin1").toString("utf8");
/** A header's value, with folding and encoded words undone. */
function header(m: Mail, name: string): string {
  const head = m.raw.split("\r\n\r\n")[0].replace(/\r\n[ \t]+/g, " ");
  const v = new RegExp(`^${name}: (.*)$`, "im").exec(head)?.[1] || "";
  return v.replace(/\?=\s+=\?/g, "?==?").replace(/=\?utf-8\?([BQ])\?(.*?)\?=/gi, (_, k, t) => (k.toUpperCase() === "B" ? Buffer.from(t, "base64").toString("utf8") : qp(t.replace(/_/g, " "))));
}
/** The text of every part, decoded. */
function body(m: Mail): string {
  const parts = /boundary="?([^";\r\n]+)/i.exec(m.raw) ? m.raw.split(`--${/boundary="?([^";\r\n]+)/i.exec(m.raw)![1]}`) : [m.raw];
  return parts
    .map((p) => {
      const at = p.indexOf("\r\n\r\n");
      const b = p.slice(at + 4);
      return /transfer-encoding: base64/i.test(p.slice(0, at)) ? Buffer.from(b, "base64").toString("utf8") : /transfer-encoding: quoted-printable/i.test(p.slice(0, at)) ? qp(b) : b;
    })
    .join("\n");
}

const SUB = "lume";
const NAME = "Lumé, साड़ी & Co";
const store = async () => (await readStore(SUB))!;
beforeEach(async () => {
  refuse = "";
  fake.docs.clear();
  fake.docs.set(`stores/${SUB}`, { id: "s1", subdomain: SUB, name: NAME, ownerId: "o1", planId: "pro", products: [] });
  fake.docs.set(`stores/${SUB}/private/data`, {
    subscribers: Array.from({ length: 7 }, (_, i) => ({ id: `s${i}`, email: `buyer${i}@example.com`, subscribedAt: "x" })),
    orders: [{ id: "o1", number: "#1001", token: "tok", customer: { name: "Asha", email: "asha@example.com" }, items: [] }],
  });
  await email.connectGmail(await store(), "lume@gmail.com", "abcd efgh ijkl mnop");
  mails.length = 0;
  smtp.asked.length = 0;
});

describe("Emails on the wire", () => {
  it("test email: right login, sender, recipient, subject and both versions of the text", async () => {
    await email.sendTest(await store());
    expect(mails).toHaveLength(1);
    const [m] = mails;
    expect([m.login, m.from, m.to]).toEqual(["lume@gmail.com:abcdefghijklmnop", "lume@gmail.com", ["lume@gmail.com"]]);
    expect(header(m, "From")).toContain("<lume@gmail.com>");
    expect(header(m, "From")).toContain(NAME);
    expect(header(m, "Subject")).toBe(`Test email from ${NAME}`);
    expect(header(m, "Content-Type")).toMatch(/^multipart\/alternative/);
    expect(body(m)).toContain(`This is a test from ${NAME}.`);
    expect(body(m)).toContain("<!doctype html>");
    // always Gmail over a secure connection
    expect(smtp.asked[0]).toMatchObject({ host: "smtp.gmail.com", port: 465, secure: true });
  });

  it("subscriber email: one each, with a working unsubscribe header", async () => {
    const r = await email.sendToSubscribers(await store(), { subject: "दिवाली offer ₹499 🎉", message: "Hello\n\nसिर्फ़ आज" });
    expect(r).toEqual({ sent: 7, failed: 0, total: 7 });
    expect(mails.map((m) => m.to.join()).sort()).toEqual(Array.from({ length: 7 }, (_, i) => `buyer${i}@example.com`));
    for (const m of mails) {
      expect(header(m, "Subject")).toBe("दिवाली offer ₹499 🎉");
      expect(header(m, "List-Unsubscribe").replace(/\s/g, "")).toBe(`<${email.unsubscribeLink(SUB, m.to[0])}>`);
      expect(header(m, "List-Unsubscribe-Post")).toBe("List-Unsubscribe=One-Click");
      expect(body(m)).toContain("सिर्फ़ आज");
    }
  });

  it("order email goes to the buyer and replies go to the shop", async () => {
    await email.emailBuyer(await store(), "o1", "Your order is on its way", "It ships today.\r\nBcc: someone@example.com");
    expect(mails[0].to).toEqual(["asha@example.com"]);
    expect(header(mails[0], "Reply-To")).toBe("lume@gmail.com");
    expect(body(mails[0])).toContain("/s/lume/order/tok");
  });

  it("a subject can't add headers or recipients", async () => {
    await email.emailBuyer(await store(), "o1", "Hi\r\nBcc: someone@example.com", "x");
    expect(mails[0].to).toEqual(["asha@example.com"]);
    expect(header(mails[0], "Bcc")).toBe("");
  });

  it("explains a refused login and a reached Gmail limit", async () => {
    refuse = "login";
    await expect(email.connectGmail(await store(), "lume@gmail.com", "abcdefghijklmnop")).rejects.toThrow(/didn't accept that App Password/);
    await expect(email.sendTest(await store())).rejects.toThrow(/didn't accept that App Password/);
    refuse = "limit";
    await expect(email.sendTest(await store())).rejects.toThrow(/paused sending/);
    expect(mails).toHaveLength(0);
  });

  it("platform email: sent as Shopersite, or skipped when it isn't set up", async () => {
    vi.stubEnv("PLATFORM_GMAIL_USER", "team@example.com");
    vi.stubEnv("PLATFORM_GMAIL_APP_PASSWORD", "abcd efgh");
    expect(await sendPlatformMail({ to: "seller@example.com", subject: "New order ₹1,299", text: "Order #1001", replyTo: "asha@example.com" })).toBe(true);
    const [m] = mails;
    expect([m.from, m.to]).toEqual(["team@example.com", ["seller@example.com"]]);
    expect(header(m, "From")).toBe("Shopersite <team@example.com>");
    expect(header(m, "Subject")).toBe("New order ₹1,299");
    expect(header(m, "Reply-To")).toBe("asha@example.com");
    expect(body(m)).toContain("Order #1001");
    vi.stubEnv("PLATFORM_GMAIL_USER", "");
    expect(await sendPlatformMail({ to: "seller@example.com", subject: "x", text: "x" })).toBe(false);
    vi.unstubAllEnvs();
  });
});
