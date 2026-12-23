Agent task visibility: the feed-status read is the shared live summary for intelligence filing, editorial triage, writing, and visual queues, so the newsroom and connected agent see the same workload.
Picture Post country and publication date live in the shared CardSpec so previews, exports and background composition stay identical.
Data Focus card creation normalises every editor field; unavailable comparisons use “Not reported” in the editor but never render on the card.
Breaking eligibility reads structured geography, and an editor-selected reserved placement is stamped as editor-placed so rotation cannot silently remove it.

- Never keyword-reject mcp/webhook leads or intelligence; exempt future write_deadline_at leads from SLA sweeping. Why: agents have multi-hour deadlines and keyword gates discarded valid stories.
- The publishability pass mark is read from newsroom config (publishability_min_score via resolvePassMark), never the PUBLISHABILITY_PASS constant directly; why: editors adjust it in Settings and every gate must agree.
- The public read-only news API lives under /api/public/v1 with all logic in src/lib/public-api.server.ts; it only returns published, public, past-dated rows with explicit column lists. Why: external MCP/ChatGPT consumers must never reach drafts or private newsroom data.
- Settings use a responsive left section navigator with one focused panel at a time; why: the newsroom has many operational controls that must remain scannable without a long stacked page.
- Read Next prefers editor-linked articles to category matches.
- Stories at or above the configured publishability pass mark skip the generic source/link standards checks in publish-guard (misattribution, credits, image and taxonomy still block); why: the score already weighs sourcing and a generic hold must not override it.
- Key Highlights writing instructions come from the editorial guide, including the MCP manifest and operating guide, and parsing/counting lives in the browser-safe key-highlights module; why: writers share one policy and sentence splitting must preserve decimal figures without clipping facts.
- Article paragraph splitting uses the shared decimal-aware sentence segmenter and repairs legacy split currency decimals; why: readability formatting must never separate a monetary figure into different paragraphs.
- Public URLs are clean on https://mwenendo.news (no /news prefix) via src/lib/clean-urls.ts; route files stay under /news; legacy hosts or /news paths get one 301 in src/lib/domain-routing.ts. Why: keep indexing through the domain migration.
- Agent clearance tools (list_clearance_queue, review_picture_post, review_data_card) act only while autopost.control_mode is auto and skip manual or editor-locked rows; logic in src/lib/newsroom/agent-clearance.server.ts. Why: the desk keeps control outside automatic mode.
- A database trigger refuses any published news_posts row whose category is not one of the six pillars; why: one publishing path bypassed the taxonomy gate and filed stories under "general".
- House-style word replacements keep the capitalisation of the word they replace; why: lowercase replacements broke title-cased headlines.
- Article structure checks (highlights count, artefact stripping, dual currency, links, subheading spacing) live in browser-safe src/lib/newsroom/structure-guard.ts, shared by submit_article, check_house_style and prepublish review; why: lint and filing gate must agree.
- Each newsroom tick retires title-matching open leads except follow-ups via src/lib/newsroom/lead-retirement.server.ts; follow-ups inherit parent external sources. Why: task_id-less filings orphaned leads and follow-ups lacked reachable sources.
- Corrections of existing articles go through the revise_article MCP tool, updating the same news_posts row with advisory diagnostics, never first-publication gates; why: no vetoes by quotas or scores, and re-filing creates duplicates.
- Retired gallery images (retired flag on news_media_gallery / newsroom_visual_assets) are excluded from searchImageLibrary; cover alt/caption/credit are saved via image-gallery.functions.ts; why: editors pull low-quality pictures from circulation in one place.
- ArticleAudience reuses related/latest and alert subscription payloads; why: no extra reader-loading calls.
- Ad consent uses append-only local choices with notice evidence and host-validated region traces; why: withdrawal must retain acceptance evidence and proxy geography must not enable tracking.
- Mobile headlines reuse LatestUpdatesFeed pagination; keep TV links visible with an empty feed. Why: discovery must not depend on broadcasts or duplicate pagination.
- Agent rules never gate hourly intelligence or breaking filing on an empty WRITE queue; why: that gate froze the board.
- Duplicate checks share src/lib/newsroom/story-match.ts (same link, indicator or figure+subject); why: rewritten headlines slipped past.
- Operating mode: operating-mode.ts plus DB triggers (0010); why: no path may bypass.
- Feeds (/rss.xml, /news-sitemap.xml): src/lib/feeds.server.ts via public API helpers; 503 on DB failure, never an empty feed.
