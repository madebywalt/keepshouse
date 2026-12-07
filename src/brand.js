// Who runs this Keeps House: the company name, postal address and phone shown to tenants and vendors.
// Set COMPANY_NAME, COMPANY_ADDRESS and COMPANY_PHONE in wrangler.jsonc (vars). setBrand(env) runs at the start of every request.
export const BRAND = { name: "Keeps House", address: "", phone: "" };
export function setBrand(env) {
  if (!env) return;
  if (env.COMPANY_NAME) BRAND.name = env.COMPANY_NAME;
  if (env.COMPANY_ADDRESS) BRAND.address = env.COMPANY_ADDRESS;
  if (env.COMPANY_PHONE) BRAND.phone = env.COMPANY_PHONE;
}
// "Name · Address · Phone", for email footers.
export const foot = () => [BRAND.name, BRAND.address, BRAND.phone].filter(Boolean).join(" · ");
// " or call (555) 555-0100" when a phone is set, else nothing.
export const callOr = () => (BRAND.phone ? ` or call ${BRAND.phone}` : "");
