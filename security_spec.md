# Mwenendo News — Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Default Deny**: Every unmatched path is denied (`match /{document=**} { allow read, write: if false; }`).
2. **Article Visibility & Integrity**:
   - Unauthenticated and non-admin readers may ONLY read (`get` or `list`) `/articles/{articleId}` documents where `resource.data.status == 'published'` and `resource.data.visibility == 'public'`. Drafts and private posts are never leaked.
   - Only verified admins (`isAdmin()`) may create, update, or delete `/articles/{articleId}`, and `category` must be one of the 6 Mwenendo pillars.
   - `author_uid` and `created_at_ts` are immutable after creation; `created_at_ts == request.time` on create and `updated_at_ts == request.time` on create/update.
3. **PII Isolation (Split Collection)**:
   - `/users/{userId}` stores only non-PII fields (`uid`, `displayName`, `photoURL`, `role`, `createdAt`, `updatedAt`) and strictly forbids setting `role != 'reader'`.
   - User email and alert preferences live exclusively in `/users/{userId}/private/{docId}` (`isOwner(userId) || isAdmin()`).
4. **Master Gate on Subcollections**:
   - `/users/{userId}/bookmarks/{bookmarkId}` and `/users/{userId}/private/{docId}` require `exists(/databases/$(database)/documents/users/$(userId))` on create/update and match `isOwner(userId)`.
5. **Subscriber PII Guard**:
   - `/subscribers/{subscriberId}` forbids blanket `list` by non-admins (`allow list: if isAdmin();`) and restricts `get`/`create`/`update` to the verified owner (`subscriberId == request.auth.uid`, `uid == request.auth.uid`, `request.auth.token.email_verified == true`) or `isAdmin()`.
6. **Path Variable & Array Hardening**:
   - All single-document path IDs validate `isValidId(id)` (`^[a-zA-Z0-9_-]+$`, `<= 128`).
   - All strings have explicit `.size()` bounds; all arrays (`tags`, `geographies`, `surfaces`) have explicit max sizes and first-element type validation.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Identity Spoofing on User Create**: Creating `/users/alice` while authenticated as `bob` with `{ uid: "alice", displayName: "Bob", role: "reader", createdAt: serverTimestamp(), updatedAt: serverTimestamp() }`.
2. **Privilege Escalation on User Create**: Creating `/users/bob` as `bob` with `role: "admin"`.
3. **Shadow Field Injection on User Update**: Updating `/users/bob` with `{ isAdmin: true }` or `{ verified: true }`.
4. **Cross-User PII Snooping**: Reading `/users/alice/private/info` while signed in as `bob`.
5. **Unauthenticated Subscriber Scraping**: Calling `list` on `/subscribers` while signed out or signed in as a non-admin reader.
6. **Subscriber UID Mismatch**: Creating `/subscribers/bob` with `{ uid: "alice", ... }`.
7. **Unverified Email Write**: Creating `/subscribers/bob` when `request.auth.token.email_verified == false`.
8. **Draft Article Leak**: Reading `/articles/draft-1` where `status: "draft"` as a non-admin user.
9. **Non-Admin Article Publish**: Creating `/articles/story-1` as a regular verified reader (`bob`).
10. **Invalid Pillar Category Poisoning**: Admin attempting to create `/articles/story-2` with `category: "general"` (not one of the 6 Mwenendo pillars).
11. **Oversized ID Poisoning**: Creating `/users/bob/bookmarks/<150-char-invalid-id!@#>` (`isValidId` failure).
12. **Client-Forged Timestamp**: Creating `/users/bob/bookmarks/bm1` with a hardcoded past `savedAt` instead of `request.time`.
