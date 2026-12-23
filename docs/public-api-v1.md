# Mwenendo Public News API v1

Read-only JSON API over published Mwenendo journalism, built to be consumed by a future ChatGPT/MCP app.

**Base URL:** `https://mwenendoafrica.business/api/public/v1` (legacy host: `https://mwenendo.news/api/public/v1`)

Canonical articles stay on `https://mwenendo.news/{slug}`. The API is a data interface, sends `X-Robots-Tag: noindex`, and never serves article pages.

## Authentication and limits

- No key needed (public, read-only). Only `GET` and `OPTIONS` exist; there are no write endpoints.
- Rate limit: 60 requests/minute per IP, best effort per edge instance. 429 with `Retry-After` when exceeded. Put a gateway or API key in front before high-volume public launch.
- CORS: open (`*`), GET only.

## What is exposed

Only `news_posts` rows with `status = 'published'`, `visibility = 'public'` and `published_at` in the past, plus `newsroom_data_cards` rows with `status = 'published'`. Columns are explicitly projected.

**Deliberately excluded:** drafts, scheduled and unlisted stories, leads, intelligence, queues, social posts, quote cards, editor/user IDs, emails, classification metadata, analytics rows, settings, credentials.

## Response shape

```json
{ "success": true, "data": { "articles": [ ... ], "pagination": { "page": 1, "limit": 20, "total": 393, "has_more": true } } }
{ "success": false, "error": { "code": "not_found", "message": "Article not found." } }
```

Timestamps are ISO 8601 UTC. Errors: 400 invalid parameter, 404 not found, 429 rate limited, 500 server error.

### Article summary fields

`id, slug, headline, summary, url, category, category_label, section, subsection, sectors[], geographies[], tags[], author, published_at, updated_at, image_url, image_alt, image_credit, publisher`.
Full article adds `kicker` (series name), `image_caption`, `content_markdown`, `sources[] {name,url}`, `canonical_url`.
`url` is always `https://mwenendo.news/{slug}`.

## Endpoints

| Endpoint                          | Params                                                                                         |
| --------------------------------- | ---------------------------------------------------------------------------------------------- |
| `GET /news/latest`                | `limit` (1-50, default 20), `page`, `category`, `section`, `sector`, `geography`, `from`, `to` |
| `GET /news/search`                | `q` (required, 2-120 chars) + all of the above. Matches headline, summary and body.            |
| `GET /news/trending`              | `limit` (max 20)                                                                               |
| `GET /news/articles/{id-or-slug}` | UUID or slug; renamed slugs are followed                                                       |
| `GET /news/category/{category}`   | pillar slug or alias (`markets` -> `african-markets`), plus list params                        |
| `GET /data-focus`                 | `limit`, `page`, `category`, `geography`                                                       |

Categories: `african-business`, `african-markets`, `african-economy`, `african-entrepreneurs`, `african-billionaires`. Dates accept `YYYY-MM-DD` or full ISO.

### Trending method

Unique readers (visitor or session) per article page over the last 48 hours, from the site's own page-view log. Each article carries `unique_readers_48h`. If fewer than 3 articles have traffic, the newest stories are returned and `basis` is `"latest"` instead of `"unique_readers_48h"`.

### Data Focus

Published Data Focus cards: headline, value, unit, qualifier, period, comparison, explanation, source, geography, card image. "Not reported" values are returned as `null`.

## Examples

```
curl "https://mwenendo.news/api/public/v1/news/latest?limit=5&category=african-economy&geography=kenya"
curl "https://mwenendo.news/api/public/v1/news/search?q=inflation&from=2026-09-01"
curl "https://mwenendo.news/api/public/v1/news/articles/kenya-reconsiders-1-billion-debt-swap-as-financing-costs-rise"
```

## Public MCP server (read-only)

A read-only MCP server for ChatGPT and other external consumers lives at `https://mwenendoafrica.business/mcp-public` (`https://mwenendo.news/mcp-public`). No authentication. Defined in `src/lib/mcp-public/index.ts`, routed in `src/routes/mcp-public.ts`.

Tools (all read-only, each a thin wrapper over the public API above, returning headline, summary, date and the `url` so ChatGPT links readers to mwenendo.news):

- `latest_news` -> `GET /news/latest`
- `search_news` -> `GET /news/search`
- `trending_news` -> `GET /news/trending`
- `get_article` -> `GET /news/articles/{id-or-slug}`
- `get_category` -> `GET /news/category/{category}`
- `get_data_focus` -> `GET /data-focus`

Keep it separate from the authenticated newsroom MCP at `/mcp`, which has write tools. For ChatGPT submission: the MCP is hosted over HTTPS, tools are described as read-only; publish a privacy policy, then register it in the OpenAI Apps/connector developer settings.
