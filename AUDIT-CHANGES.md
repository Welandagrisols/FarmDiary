# Farm Diary – audit changes

## Checked, and found sound
- Type check (app + API server): no errors.  Tests: all pass (48, including 2 new date tests).
- No React hook-rule violations. All 40 screens exist; every navigation link points to a real screen.
- API server: every admin/farm route verifies the login token and the person's role; migration only writes
  to farms the signed-in user owns.
- Most-used screen (log-activity) is already a 6-step wizard with quick-log shortcuts.
- Budget (planned vs spent) is calculated the same way on Home, Season Control and Schedule.

## Fixed
1. **Startup** (app/_layout.tsx, app.json): splash stays until sign-in state is known, goes straight to login/farm
   list; splash colour matches the app; 6 s safety timeout.
2. **Error screen** (components/ErrorFallback.tsx): shows the real error text in installed builds.
3. **Migration dead end** (app/migration.tsx): added "Continue for now" so a user is never trapped.
4. **Server calls** (lib/api.ts): admin/team/migration calls now time out, survive non-JSON replies and give plain
   messages; server address accepts name.replit.app / https://name.replit.app / trailing slash.
5. **API server** (api-server/src/app.ts): bad/oversized requests and unknown paths answer in JSON, not HTML.
6. **Unreachable screens** (app/(tabs)/more.tsx): the Admin screen and Personal Expenses screen had no link anywhere.
   Added rows (Admin for platform admins; Personal Expenses for admin/owner/manager).
7. **Menu showed rows people could not open** (more.tsx): "Full P&L Report" and "Farm Team" are now hidden
   from roles those screens refuse.
8. **Double header on Add planting** (app/_layout.tsx): screen was missing from the stack list, so it got a default
   header with the route name on top of its own header.
9. **Numbers that did not match** (app/season-control.tsx): Revenue and Net P&L there counted harvest-record values only,
   while Home, Season Report and Season History count recorded sales. All now use the same shared function.
10. **Wrong "today" after midnight** (lib/local-date.ts + 9 files, 15 places): dates used the UTC day, which in Kenya
    (UTC+3) is yesterday between 00:00 and 03:00. Affected default dates for costs, observations, inventory,
    planting, personal expenses, season setup, the Today/Yesterday chips, and quick-complete activities.
11. **edit-activity.tsx**: an unguarded promise now has an error handler.

## Still needs doing (configuration, not code)
- Set EXPO_PUBLIC_DOMAIN (API server domain, no https://) as an EAS variable for `preview`, and host the API server.
- Replace placeholder icon/splash images in assets/images with the real logo.
- Confirm Row Level Security is on for every Supabase table (the anon key is public).

## Not changed on purpose
- The role list ["admin","owner","manager"] is repeated in about a dozen screens. It is consistent today; moving it
  into one shared helper would be a sensible clean-up but touches many screens, so it is left for a separate change.
