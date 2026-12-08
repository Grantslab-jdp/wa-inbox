// Topic labels the inbox sets automatically from what the customer asked (one at a time; a newer topic replaces the older one).
// "Trade enquiry" is deliberately not "Trade": the hand-set Trade label unlocks trade prices in drafts.
export const AUTO_LABELS = ["Stone enquiry", "Ring enquiry", "Order", "Returns", "Trade enquiry", "Spam"] as const;
export type AutoLabel = (typeof AUTO_LABELS)[number];

// What the label picker offers; any custom label can be typed too.
export const PRESET_LABELS = [...AUTO_LABELS, "Trade", "Quoted", "Paid", "Shipped", "Follow up"];

export function isSpam(labels: string[] | null | undefined) {
  return (labels ?? []).includes("Spam");
}

export function labelColour(label: string): string {
  if (label === "Spam") return "hsl(0 0% 55%)";
  let h = 0;
  for (const ch of label.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `hsl(${h} 45% 70%)`;
}

// Labels that mean the customer has actually bought something (the Orders filter).
export const ORDER_LABELS = ["Order", "Paid", "Shipped"];
export function hasOrdered(labels: string[] | null | undefined) {
  return (labels ?? []).some((l) => ORDER_LABELS.includes(l));
}
