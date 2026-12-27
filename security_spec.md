# Security Specification & Invariants — LUCKY ONLINE

## 1. Data Invariants
1. **Admin Authority**: Only verified bootstrap owner (`kkurengemu9@gmail.com` with `email_verified == true`) or UIDs registered in `/admins/{uid}` may create/edit/delete booths, prizes, notices, global settings, grant coins, or force-stop booths.
2. **Coin Integrity**: Regular users cannot mint, increase, or arbitrarily set their own `coins`, `freeCoins`, `paidCoins`, or `tickets`. Registration strictly requires all balances initialized to `0`. Regular users may only decrement `coins` during gameplay, never below `0`.
3. **Single-Player Booth Lock**: Only one user can occupy a booth (`currentPlayerId`). Another user cannot overwrite an active player's `currentPlayerId` while `turnExpiresAt > request.time.toMillis()`.
4. **PII Isolation**: `/users/{uid}` contains `email` and balances; reads are strictly limited to the document owner (`request.auth.uid == uid`) or `isAdmin()`. No blanket signed-in list query is permitted.
5. **History Integrity**: `/coinHistory` and `/playHistory` rows are readable only by their owner (`resource.data.uid == request.auth.uid`) or `isAdmin()`. Users cannot forge `grant` or `refund` ledger entries.
6. **Public Catalogs Read-Only to Players**: `/booths`, `/prizes`, `/notices`, and `/settings/global` are readable publicly for browsing, while mutations are restricted to admins (plus narrowly scoped turn-claim/release/queueCount actions for authenticated verified users).
7. **Secrets Boundary**: MQTT passwords are NEVER stored in `/settings/global`, `/booths`, or client source code.

## 2. Adversarial Test Matrix ("Dirty Dozen")
1. Self-assign admin role via `POST /admins/{myUid}` -> **DENIED**
2. Register user profile with `coins: 99999` -> **DENIED**
3. Update own user profile to increase `coins` from `10` to `500` -> **DENIED**
4. Spoof admin email with `email_verified: false` -> **DENIED**
5. Read another user's `/users/{otherUid}` PII document -> **DENIED**
6. Blanket `list` on `/users` by non-admin -> **DENIED**
7. Shadow field injection (`isAdmin: true`) on `/users/{uid}` update -> **DENIED**
8. Hijack active booth (`currentPlayerId` overwrite) while another user's turn is active -> **DENIED**
9. Non-admin creates/deletes `/booths/{boothId}` or `/prizes/{prizeId}` -> **DENIED**
10. Non-admin modifies `priceCoins`, `mqttTopicPrefix`, or `emergencyStopped` -> **DENIED**
11. User writes a fake `grant` entry to `/coinHistory` -> **DENIED**
12. Overlong ID poisoning (`> 128 chars` or special chars) on document creation -> **DENIED**

## 3. Production Notes
Please review and further harden `firestore.rules` before launching broadly to the public (especially adding Firebase Cloud Functions or Cloudflare Workers backend verification if accepting real-money payments).
