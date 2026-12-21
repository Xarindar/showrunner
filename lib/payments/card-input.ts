export const cardInputMessage = "Remove the card number from this field. Enter card details only in the payment form.";

function hasCardChecksum(digits: string) {
  if (!/^[1-9]\d{12,18}$/.test(digits)) return false;
  let sum = 0;
  for (let index = digits.length - 1; index >= 0; index--) {
    const digit = Number(digits[index]);
    const weighted = (digits.length - index) % 2 === 0 ? digit * 2 : digit;
    sum += weighted > 9 ? weighted - 9 : weighted;
  }
  return sum % 10 === 0;
}

export function containsLikelyCardNumber(value: unknown, field?: string) {
  if (typeof value !== "string") return false;
  const text = value.normalize("NFKC").trim();
  // Keep explicit international phone numbers, which have up to 15 digits.
  if (field === "phone" && /^\+[1-9][\d ().-]+$/.test(text) && text.replace(/\D/g, "").length <= 15) return false;
  // Check contiguous runs independently so a pasted number beside a ZIP still matches.
  const runs = text.match(/\d+/g) ?? [];
  if (runs.some(hasCardChecksum)) return true;
  const groups = text.match(/\d(?:[\s\u2010-\u2015-]*\d)+/g) ?? [];
  return groups.some((group) => hasCardChecksum(group.replace(/\D/g, "")));
}
