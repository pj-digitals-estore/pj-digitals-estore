// Mobile numbers with a country code, stored as E.164 (+919876543210). Pure, so the rules are tested.
// A number without a code is read as India, which is how every address saved before this was entered.

export type PhoneCountry = { code: string; dial: string; name: string; flag: string; rule: RegExp };
export const PHONE_COUNTRIES: PhoneCountry[] = [
  { code: "IN", dial: "91", name: "India", flag: "🇮🇳", rule: /^[6-9]\d{9}$/ },
  { code: "AE", dial: "971", name: "United Arab Emirates", flag: "🇦🇪", rule: /^5\d{8}$/ },
  { code: "SA", dial: "966", name: "Saudi Arabia", flag: "🇸🇦", rule: /^5\d{8}$/ },
  { code: "QA", dial: "974", name: "Qatar", flag: "🇶🇦", rule: /^[3567]\d{7}$/ },
  { code: "KW", dial: "965", name: "Kuwait", flag: "🇰🇼", rule: /^[569]\d{7}$/ },
  { code: "OM", dial: "968", name: "Oman", flag: "🇴🇲", rule: /^[79]\d{7}$/ },
  { code: "BH", dial: "973", name: "Bahrain", flag: "🇧🇭", rule: /^[36]\d{7}$/ },
  { code: "SG", dial: "65", name: "Singapore", flag: "🇸🇬", rule: /^[89]\d{7}$/ },
  { code: "MY", dial: "60", name: "Malaysia", flag: "🇲🇾", rule: /^1\d{8,9}$/ },
  { code: "GB", dial: "44", name: "United Kingdom", flag: "🇬🇧", rule: /^7\d{9}$/ },
  { code: "US", dial: "1", name: "United States / Canada", flag: "🇺🇸", rule: /^[2-9]\d{2}[2-9]\d{6}$/ },
  { code: "AU", dial: "61", name: "Australia", flag: "🇦🇺", rule: /^4\d{8}$/ },
];

export type ParsedPhone = { valid: boolean; e164?: string; dial?: string; national?: string; country?: string; reason?: string };

export const parsePhone = (raw: unknown, defaultDial = "91"): ParsedPhone => {
  const text = String(raw ?? "").trim();
  if (!text) return { valid: false, reason: "empty" };
  let digits = text.replace(/\D/g, "");
  let explicit = text.startsWith("+");
  if (!explicit && digits.startsWith("00")) { explicit = true; digits = digits.slice(2); }
  if (!explicit && defaultDial === "91" && digits.length === 12 && digits.startsWith("91")) explicit = true; // "919876543210"

  let c: PhoneCountry | undefined;
  let national: string;
  if (explicit) {
    c = [...PHONE_COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((x) => digits.startsWith(x.dial));
    if (!c) return { valid: false, reason: "country" };
    national = digits.slice(c.dial.length);
  } else {
    c = PHONE_COUNTRIES.find((x) => x.dial === defaultDial);
    if (!c) return { valid: false, reason: "country" };
    national = digits.startsWith("0") ? digits.slice(1) : digits;
  }
  if (!c.rule.test(national)) return { valid: false, dial: c.dial, national, country: c.code, reason: "number" };
  return { valid: true, e164: `+${c.dial}${national}`, dial: c.dial, national, country: c.code };
};

export const phoneProblem = (p: ParsedPhone) =>
  p.valid ? null : p.reason === "country" ? "That country code is not supported" : "Enter a valid mobile number with its country code";
