# Stokvel360 starter
Cash records only. No money moves through this application.
1. Create a fresh Supabase project. Run schema.sql in SQL Editor once.
2. Enable email/password authentication and configure email confirmation and site URL in Supabase.
3. Upload the contents of this folder to a private GitHub repository.
4. Create a Render Node web service from that repository. Build: npm install. Start: npm start. Set SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY in Render Environment. Never commit secrets.
5. Register accounts, verify email, sign in, share membership IDs privately, invite and accept members before creating an event.

Included: group membership, event-specific obligations, partial cash records, internal notices, expiring collector access, responsive interface. Membership ID becomes available after first login. Events snapshot accepted members at creation. No payment deletion UI. Temporary collectors use their own accounts, not shared passwords.

Not included yet: Brevo, scheduled overdue reminders, password recovery UI, exports, cash handover, platform admin, receipt PDFs, payment reversals, PWA. This is an untested starter, not production-ready. Test permissions and transactions with dummy accounts before recording real money. Review POPIA and security before launch. Session expires on token expiry; sign in again. No live Supabase or Render testing performed.
