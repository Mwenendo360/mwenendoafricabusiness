# Mwenendo TV

- Mwenendo TV (tv.server) lists only published videos from the video queue folded to one entry per story or per chart (card_spec.marketChartId), published podcast episodes read from the episode table only (their queue rows are skipped), plus editor uploads, served through the token-free media proxy; TvItem.section puts podcasts and charts on their own shelves; no external desk feed, embedded desk or sign-in gate. Why: the Grok desk was delinked, the page is open to readers, and each social page gets its own queue row so unfolded rows repeat a video.
- The Mwenendo TV featured place is the single tv_featured row, read by the public list and written only through the admin-checked pin function as the signed-in user; the pinned video leads, else the newest. Why: the table's own rule must refuse non-admins even if a caller skips the page.
- The Mwenendo TV ticker reads air times from card_spec.airAt on cleared, unsent podcast and chart queue rows (tv-air owns the rules, air-time.server writes them); no sender reads airAt. Why: an air time is a plan the editor chose, and nothing may post by itself when it arrives.
- Public TV reads get the database through tvDb in tv.server. Why: the page makes two reads at once and separate loads resolved different modules.

# Reader analytics

- Which visits count as readers is decided only in the browser-safe analytics-filter module: bot user agents are refused at recording, and both reports drop single-view direct desktop visits with no engagement signal and report the number dropped. Why: crawlers were about 95% of recorded sessions and buried real behaviour.
- The page-view tracker reports nothing until a human input event, then on the schedule in analytics-filter. Why: a rendered page with no reader must stay indistinguishable from a crawler, and late first reports recorded short visits as zero.

# Public story surfaces

- Breaking lasts 12 hours from publication for every story (front-page module), enforced both by the strip itself and by the newsroom rotation, which also clears older rows outside its read window. Why: edit timestamps restarted the clock and month-old stories stayed in the strip.
- Front-page shelves are filled in page order through planShelves so a story shows once; a shelf with nothing left is omitted. Latest lists are feeds and exempt. Why: the lead repeated in four places.
- Link-preview pictures come from shareImageUrl: own covers go through the read-only share-image address (1200x630 JPEG, resized by an outside image service, kept at the edge, house card on failure). Why: stored covers are multi-megabyte SVGs that social networks do not draw, and the server cannot rasterise.
- Reader-facing tags and bylines come from the public-story module (newsroom markers dropped; house copy credited to its section's desk). Why: workflow tags leaked onto story pages.

# Billionaire Index

- The Mwenendo Billionaire Index is a stored copy of one public ranking feed, refreshed only by the scheduled hook (billionaire-index.server) and read through its public server function; selection, ranking and figure formatting live in the browser-safe billionaire-index module. Why: pages must never call the outside ranking per visit, and the section preview and full page must agree.
- An index refresh that fails or returns a thin list keeps the previous rows, and a failed read reports unavailable rather than an empty index. Why: an outage at the source must not blank a public page.
