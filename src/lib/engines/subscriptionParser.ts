export interface ParsedSubscription {
  name: string;
  amount: number;
  cycle: 'Monthly' | 'Quarterly' | 'Yearly';
  paymentMethod: 'UPI AutoPay' | 'Credit Card' | 'Debit Card' | 'NetBanking';
  nextBillingDate: string;
}

export function parseSubscriptionMessage(rawText: string): ParsedSubscription | null {
  const text = rawText.trim();
  if (!text) return null;

  // Match INR / Rs / ₹ amount
  const amountMatch = text.match(/(?:₹|Rs\.?|INR)\s*([0-9,]+(?:\.[0-9]{1,2})?)/i);
  const amount = amountMatch ? Number(amountMatch[1].replace(/,/g, '')) : 0;

  // Detect cycle
  let cycle: ParsedSubscription['cycle'] = 'Monthly';
  if (/\b(annual|yearly|year|12\s*months)\b/i.test(text)) cycle = 'Yearly';
  else if (/\b(quarter|quarterly|3\s*months)\b/i.test(text)) cycle = 'Quarterly';

  // Detect payment rail
  let paymentMethod: ParsedSubscription['paymentMethod'] = 'UPI AutoPay';
  if (/credit\s*card|cc\s*ending/i.test(text)) paymentMethod = 'Credit Card';
  else if (/debit\s*card/i.test(text)) paymentMethod = 'Debit Card';
  else if (/netbanking|nach|ecs/i.test(text)) paymentMethod = 'NetBanking';

  // Extract merchant / service name
  let name = 'Recurring Subscription';
  const patterns = [
    /(?:towards|for|to|at|merchant|on)\s+([A-Z][A-Za-z0-9 &.+_-]{2,32})/i,
    /([A-Za-z0-9 ._-]{3,28})\s+(?:subscription|plan|membership|autopay|mandate)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m && m[1]) {
      name = m[1].replace(/\s+(on|via|from|using|dated).*$/i, '').trim();
      break;
    }
  }

  // Next billing date: try parsing dd-mmm-yyyy or yyyy-mm-dd, else +30 days
  const next = new Date();
  const isoMatch = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  let nextBillingDate: string;
  if (isoMatch) {
    nextBillingDate = isoMatch[1];
  } else {
    const offsetDays = cycle === 'Yearly' ? 365 : cycle === 'Quarterly' ? 90 : 30;
    next.setDate(next.getDate() + offsetDays);
    nextBillingDate = next.toISOString().slice(0, 10);
  }

  if (amount <= 0 && name === 'Recurring Subscription') return null;

  return {
    name,
    amount: Math.round(amount),
    cycle,
    paymentMethod,
    nextBillingDate,
  };
}
