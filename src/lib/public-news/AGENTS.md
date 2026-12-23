# Public reader resilience

- Public news reads use a bounded live query, a five-minute fresh cache, a seven-day last-good edge copy and a bundled public-only snapshot; why: a paused news database must not become an SSR error screen.
- Cache API stale serving is explicit, not inferred from HTTP directives; why: Cloudflare does not implement stale-if-error or stale-while-revalidate in cache.match/put.
- Never cache authenticated requests, application screens, cookies, error pages or partial/unavailable results as shared HTML; why: reader caches must not expose editorial sessions or overwrite good stories with an outage.
- Only successful public, published, past-dated reads enter data snapshots, and unavailable detail reads remain distinct from confirmed absence; why: private stories stay private and an outage must not become a false 404.
- The bundled snapshot is populated from the read-only public API by the capture script and deployed with the app; why: cache entries are local and evictable, not durable cross-region storage.
- Snapshot capture must complete before replacing the archive and must never use private API keys or database dumps; why: failed capture must not destroy the previous public copy.
- The front page retries rejected or empty-unavailable lists twice with bounded backoff, keeps flagged lists stale and retries them every ten seconds while visible and on reconnect/focus; its merged story pool includes the latest feed and suppresses the unavailable notice whenever any feed has stories. Optional TV reads stay isolated. Why: an immediately repeated failure stayed on screen despite other loaded stories.
- The capture script keeps only the newest stories (capped count). Why: the snapshot is bundled and sits in server memory on every request.
- Every write to a published article forgets its saved public copy (forgetPublicArticle), and a server re-checks the shared store before reusing a copy it has held for a while. Why: a saved caption or correction stayed invisible on the live page until the copy expired.
