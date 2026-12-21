// Mercelo's plans and add-ons, in one place: the pricing page, the Connections page and the server
// all read these. Prices are launch proposals: change them here and everything follows.
//
// Connection Slots: how many customer-facing chat accounts a business can connect. Only messaging
// accounts use slots; payments, calendars, knowledge and AI connectors are included.

export const PLANS = {
  essential: {
    id: "essential", name: "Essential", tagline: "Start with the essentials.", monthly: 29, yearly: 290,
    slots: 1, perPlatform: 1, conversations: 500, seats: 1, extraSlots: false,
  },
  business: {
    id: "business", name: "Business", tagline: "Grow without the extra work.", monthly: 49, yearly: 490,
    slots: 5, perPlatform: Infinity, conversations: 2000, seats: 3, extraSlots: true, recommended: true,
  },
  pro: {
    id: "pro", name: "Pro", tagline: "Power your entire operation.", monthly: 99, yearly: 990,
    slots: 10, perPlatform: Infinity, conversations: 5000, seats: 10, extraSlots: true,
  },
};
export const PLAN_ORDER = ["essential", "business", "pro"];
export const DEFAULT_PLAN = "essential"; // until billing exists, every business is on Essential

export const EXTRA_SLOT_PRICE = 10; // per account, per month; renews with the subscription
export const MAX_EXTRA_SLOTS = 50;
export const CONVERSATION_PACK = { size: 500, price: 15 }; // one-time; used up, never renews
export const SEAT_PRICE = 5; // per team member, per month
export const ALERT_AT = 0.8; // warn the owner at 80% of their slots

// Managed websites are a separate service from the software: Mercelo builds and runs the site.
// features: what each plan delivers today. coming: promised later, shown apart as "Coming next", never as ready.
export const WEBSITES = [
  { id: "launch", name: "Launch", tagline: "For local businesses.", monthly: 99, build: 299, features: ["Up to 5 pages", "Custom design", "Managed hosting", "Mobile ready", "Basic SEO", "Contact forms", "30 min of edits a month"] },
  { id: "growth", name: "Growth", tagline: "For established businesses.", monthly: 150, build: 599, recommended: true, features: ["Up to 15 pages", "Advanced design", "Booking on your site", "Website analytics", "SEO foundations", "90 min of edits a month"], coming: ["Mila on your site"] },
  { id: "commerce", name: "Commerce", tagline: "For online stores.", monthly: 249, build: 999, features: ["Custom storefront", "Up to 100 products to start", "Checkout", "Product management", "Advanced animations", "Sales analytics", "3 hours of edits a month"] },
];

// Connector kinds that use a slot.
export const MESSAGING = ["instagram", "whatsapp", "messenger", "tiktok", "telegram", "gmail", "outlook"];

export const planFor = (id) => PLANS[id] ?? PLANS[DEFAULT_PLAN];

// Slots a business has: its plan's, plus any it bought (only plans that allow buying more).
export function slotLimit(planId, extraSlots = 0) {
  const plan = planFor(planId);
  return plan.slots + (plan.extraSlots ? Math.max(0, Math.min(MAX_EXTRA_SLOTS, extraSlots | 0)) : 0);
}

export function slotUsage(planId, channels, extraSlots = 0) {
  const plan = planFor(planId);
  const limit = slotLimit(planId, extraSlots);
  const used = channels.filter((c) => MESSAGING.includes(c.kind)).length;
  return { plan, used, limit, extra: limit - plan.slots, ratio: Math.min(1, used / limit), almostFull: used / limit >= ALERT_AT, full: used >= limit };
}

// The server asks this before saving a newly authorized account. Reconnecting an account the business
// already has never uses another slot.
export function canConnect(planId, channels, kind, accountId, extraSlots = 0) {
  if (!MESSAGING.includes(kind)) return { ok: true };
  if (channels.some((c) => c.kind === kind && c.externalAccountId === accountId)) return { ok: true, reconnect: true };
  const { plan, full } = slotUsage(planId, channels, extraSlots);
  if (channels.filter((c) => c.kind === kind).length >= plan.perPlatform) return { ok: false, reason: "platform_full" };
  if (full) return { ok: false, reason: "slots_full" };
  return { ok: true };
}

// What adding `add` slots would cost each month, or why it can't be done.
export function slotQuote(planId, extraSlots, add) {
  const plan = planFor(planId);
  if (!plan.extraSlots) return { ok: false, reason: "upgrade", message: `${plan.name} has 1 account. Move to Business for 5, and to buy more.` };
  if (!Number.isInteger(add) || add < 1) return { ok: false, reason: "invalid", message: "Choose how many slots to add." };
  if ((extraSlots | 0) + add > MAX_EXTRA_SLOTS) return { ok: false, reason: "too_many", message: `You can add up to ${MAX_EXTRA_SLOTS} extra slots. Contact us for more.` };
  const total = (extraSlots | 0) + add;
  return { ok: true, add, newLimit: plan.slots + total, addMonthly: add * EXTRA_SLOT_PRICE, newMonthly: plan.monthly + total * EXTRA_SLOT_PRICE };
}

// The pricing page's plan builder: a plan, plus extra accounts and conversation packs.
// Yearly works like the plans: 10 months' price for 12, extra accounts included.
export function buildQuote(planId, { extra = 0, packs = 0, yearly = false } = {}) {
  const plan = planFor(planId);
  const accounts = plan.extraSlots ? Math.max(0, Math.min(MAX_EXTRA_SLOTS, extra | 0)) : 0;
  const pk = Math.max(0, Math.min(20, packs | 0));
  const months = yearly ? 10 : 1;
  const base = yearly ? plan.yearly : plan.monthly;
  const accountsCost = accounts * EXTRA_SLOT_PRICE * months;
  const packsCost = pk * CONVERSATION_PACK.price;
  return {
    plan, extra: accounts, packs: pk, yearly,
    slots: plan.slots + accounts,
    conversations: plan.conversations, packConversations: pk * CONVERSATION_PACK.size,
    seats: plan.seats,
    lines: [
      { key: "plan", label: `${plan.name} plan`, amount: base },
      ...(accounts ? [{ key: "extra", label: `${accounts} more ${accounts === 1 ? "account" : "accounts"}`, amount: accountsCost }] : []),
    ],
    recurring: base + accountsCost,
    once: packsCost,
    per: yearly ? "year" : "month",
  };
}
