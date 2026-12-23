# Reader story page

- The public story page keeps the story uninterrupted: sign-up, citation and disclaimer blocks render after the body, and the Up next card is the first thing after the last paragraph. Why: mid-story boxes and late recirculation lost readers before they finished.
- NewsMarkdown renders story links as router links only with the reader flag; editor previews keep plain anchors. Why: in-app navigation avoids a reload and a redirect, and previews must not leave the desk.
- Section links on the story page use the section's label and its own page, never the stored slug or a front-page filter. Why: raw slugs were printed and the links were not crawlable section pages.
- A story carries at most two in-body suggestions. Why: up to seven interrupted long stories.
- Section pages list dated cards 24 at a time through SectionStories and show only subcategories that have stories, as plain links. Why: undated 60-card walls and an empty menu.
- The public story body is drawn by StoryBody; a chart listicle's video goes straight after the third prose paragraph (headings, tables, lists and pictures not counted), once. Why: the editor asked for the chart inside the article, after the opening ranking.
- Website-only video framing lives in ChartVideoPlayer and MwenendoTvPage's VideoFrame, not saved media shape or the social sender. Why: web presentation must not alter exported files or ordinary story videos.
- Billionaire Index previews (section table, front-page side list) are the shared components in BillionaireIndex, read through its one query and rendering nothing when the index is unavailable. Why: the front page and section must agree and never break on a missing index.
- The index scroller receives the page's filtered entries and reuses its worth/change formatting; animation has a visible pause control and respects reduced motion. Why: the strip must agree with the table and remain readable without motion.
- The index methodology card uses page-local disclosure state and the existing MwenendoLogo, leaving refresh data untouched. Why: this is reader presentation, not an ingest or branding change.
