# Keeps House

Property software for 5 to 200 units: rent, tenants, repairs and books in one place, on your own Stripe and your own web address.

- **Keeps Rent**: tenants pay through your own Stripe account. Keeps House never holds the money and adds no fee.
- **Keeps Tabs**: tenants, leases, move-ins and who's late, with a tenant portal on your own address.
- **Keeps Up**: repairs and vendors in one list. Vendors get a work-order link that opens on their phone.
- **Keeps Books**: rent, payments and fees roll into one monthly file for QuickBooks, with rent received by month for every unit and a statement for every tenant.

Website: https://keepshouse.com

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/madebywalt/keepshouse)

The button copies this code to your GitHub account and deploys it to your Cloudflare account. Then follow the steps below to add your database, Stripe and email.

## What you need

- A free Cloudflare account (Keeps House runs on Cloudflare Workers with a D1 database).
- Node.js 20 or newer.
- A Stripe account to collect rent, and a Resend account to send email.

## Set up

```
git clone <this repository>
cd keepshouse
npm install
npx wrangler d1 create keepshouse
```

1. Put the database id from that last command into `wrangler.jsonc`, and fill in every value marked `<...>` (your company name and address, your app and portal addresses, Stripe and email settings).
2. Add the secrets:

   ```
   npx wrangler secret put STRIPE_SECRET_KEY
   npx wrangler secret put STRIPE_WEBHOOK_SECRET
   npx wrangler secret put RESEND_API_KEY
   ```

3. Staff sign-in: by default (`STAFF_SIGNIN` = `email`) your team signs in with a link sent to their email. Put your own address in `OWNER_EMAIL`; add everyone else in Settings > Team. To use Cloudflare Access instead, set `STAFF_SIGNIN` to `access` and fill in the Access team domain and Audience tag.
4. Create the tables and deploy:

   ```
   npm run setup
   ```

5. Optional: load made-up sample data to look around (`npm run sample`).

Open your app address, add your first building, connect Stripe, and invite tenants to their portal.

Notes:
- Suggested rents use HUD Fair Market Rents. The numbers in `public/unit.js` are an example (Pittsburgh, FY2027); replace them with your area's from huduser.gov.
- Card payments are off until you turn them on (`CARD_PAYMENTS`). Late fees are set in Settings > Money and stay off until you switch them on.
- Already running Keeps House? After pulling this version, run the new tables once: `npx wrangler d1 execute keepshouse --remote --file d1/upgrade-dec17.sql`.
- Payments by email: point an Email Routing address at this Worker and forward your bank's Zelle, Venmo or Cash App notices to it; they show on Rent under Payments to confirm.

## Hosted

Rather not run a server? Hosted Keeps House opens to a waiting list first: https://keepshouse.com/start/

## License

Keeps House is released under the GNU Affero General Public License v3.0 (AGPL-3.0). See `LICENSE`.
In plain words: you can use, change and share the code for free. If you change it and offer it to others as an online service, you share your changes under the same license.

Copyright (C) 2026 Keeps House contributors.
