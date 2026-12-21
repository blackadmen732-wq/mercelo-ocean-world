// What the pricing page says about each plan. Numbers come from lib/plans.js.
// `soon: true` marks what isn't built yet: the page shows it as "Soon", never as ready.
import { PLANS } from "./plans.js";

const fmt = (n) => n.toLocaleString("en-US");
export const LIMITS = (p) => [
  [p.slots === 1 ? "1 account" : `${p.slots} accounts`, "Instagram, and more apps as they open"],
  [`${fmt(p.conversations)} AI conversations`, "every month"],
  [p.seats === 1 ? "1 team member" : `${p.seats} team members`, null],
];

export const CARD_FEATURES = {
  essential: [["Mila, your AI helper"], ["Inbox for every chat"], ["Your services, prices and hours"], ["Bookings"], ["Orders", true], ["Payment links", true], ["Basic insights", true]],
  business: [["Everything in Essential"], ["Several accounts per app", true], ["Add accounts for $10/month"], ["Team inbox", true], ["Advanced insights", true], ["Context for each account", true]],
  pro: [["Everything in Business"], ["Team roles and permissions", true], ["Live service tracking", true], ["Detailed business insights", true], ["Data exports", true], ["Priority support"]],
};

// Comparison rows: [label, essential, business, pro, soon?]. true = included, false = not, text = as written.
export const COMPARE = [
  ["Price", (p) => `$${p.monthly}/mo`],
  ["AI conversations each month", (p) => fmt(p.conversations)],
  ["Connected accounts", (p) => String(p.slots)],
  ["Several accounts on one app", (p) => p.perPlatform > 1, true],
  ["Extra accounts, $10/month each", (p) => p.extraSlots],
  ["Team members", (p) => String(p.seats), true],
  ["Mila, your AI helper", () => true],
  ["Inbox", () => true],
  ["Services, products and prices", () => true],
  ["Bookings", () => true],
  ["Orders", () => true, true],
  ["Payment links (Stripe, Square, PayPal)", () => true, true],
  ["Mila on your website", () => true, true],
  ["Google Drive, Sheets and Notion", () => true, true],
  ["Connect ChatGPT, Claude and Gemini", () => true],
  ["Insights", (p) => ({ essential: "Basic", business: "Advanced", pro: "Full" })[p.id], true],
  ["Live service tracking", (p) => p.id === "pro", true],
  ["Data exports", (p) => p.id === "pro", true],
  ["Support", (p) => (p.id === "pro" ? "Priority" : "Standard")],
  ["Commission on your sales", () => "0%"],
].map(([label, get, soon]) => ({ label, soon: !!soon, values: ["essential", "business", "pro"].map((id) => get(PLANS[id])) }));

export const ADDONS = [
  { art: "account", title: "1 more account", price: "$10", per: "/month", note: "Business and Pro" },
  { art: "chat", title: "500 conversations", price: "$15", per: "once", note: "Used up, never renews" },
  { art: "seat", title: "1 more team member", price: "$5", per: "/month", note: "Soon", soon: true },
  { art: "page", title: "1 more website page", price: "From $49", per: "once", note: "With a website plan" },
];
