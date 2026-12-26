# Mwenendo: OpenAI / ChatGPT connector submission package

## Identity

- **App name:** Mwenendo
- **Website URL:** https://mwenendoafrica.business
- **MCP server URL:** https://mwenendoafrica.business/mcp-public (Streamable HTTP, stateless, POST)
- **Authentication:** None (public, read-only)
- **Privacy Policy URL:** https://mwenendoafrica.business/privacy
- **Terms of Service URL:** https://mwenendoafrica.business/terms
- **Verified publisher:** Mwenendo Media
- **Supported countries:** All countries
- **Editorial Policy URL:** https://mwenendoafrica.business/editorial-policy
- **About URL:** https://mwenendoafrica.business/about
- **Contact email:** mwenendoafrica@gmail.com
- **Logo:** https://mwenendoafrica.business/mwenendo-logo.png (also `public/app-icon-512.png`, `public/news-app-icon-512.png`)

## Publisher information available in the project

- Publisher name: Mwenendo (independent digital business news publication)
- Social: https://x.com/Mwenendo360, https://www.facebook.com/mwenendoafrika/, https://www.linkedin.com/company/mwenendo-africa/
- Not present in the project (supply yourself if OpenAI asks): registered legal entity name, postal address, company registration number, phone number.

## Short description

Latest Kenya and Africa business news, markets, economy and Data Focus figures from Mwenendo, with links to every story.

## Full description

Mwenendo brings independent Kenya and Africa business journalism into ChatGPT. Ask for the latest news, search Mwenendo's coverage of a company, person, country or topic, see what readers are reading most, browse the five editorial pillars (African Business, African Markets, African Economy, African Entrepreneurs, African Billionaires), read a full article with its sources, or get Mwenendo's published Data Focus figures. Every result comes from published Mwenendo journalism and includes the canonical link to read the full story on mwenendoafrica.business. The connector is read-only and needs no sign-in.

## Tools (all read-only, idempotent)

| Tool           | Description                                                                                                     |
| -------------- | --------------------------------------------------------------------------------------------------------------- |
| latest_news    | Latest published Mwenendo journalism, newest first; filters for category, section, sector, country, date range. |
| search_news    | Search published journalism by keyword, company, person, country, sector or topic.                              |
| trending_news  | Most-read published stories of the last 48 hours (falls back to newest when traffic is thin).                   |
| get_article    | Full text, metadata and credited sources for one article, by id or slug.                                        |
| get_category   | Latest stories in one of the five editorial pillars.                                                            |
| get_data_focus | Published Data Focus cards: figure, unit, period, comparison, explanation, source.                              |

## Example prompts

1. What are the latest news stories on Mwenendo?
2. What's happening in African markets today?
3. Search Mwenendo for Safaricom.
4. What are the biggest Kenyan business stories this week?
5. Show me Mwenendo's trending stories.
6. Give me the latest African economy stories.
7. Find Mwenendo's latest Data Focus updates.
8. Summarise Mwenendo's article on telcos becoming financial institutions.

## Supported capabilities

Latest news, keyword search, trending, category browsing, full-article retrieval with sources, Data Focus figures, pagination (up to 50 per page).

## Known limitations

- English only; coverage limited to what Mwenendo has published.
- Search is keyword matching, not semantic.
- No live market prices, no personal financial advice.
- Trending depends on site traffic; returns newest stories when traffic is thin.
- Some older articles credit a source by name without a link; some have a generic brand image instead of a story photo.
- Rate limit: about 60 requests per minute per IP (best effort).

## Security model

- Separate endpoint from the authenticated newsroom connector at /mcp; no write tools exist on /mcp-public.
- Queries are hard-filtered to status = published, visibility = public and a past publication time; drafts, scheduled and unlisted stories return "Article not found".
- Explicit column lists only; no staff, user, email, internal scoring, queue, settings or credential fields are selectable.
- Errors return short generic messages; no stack traces, SQL or environment data.
- Credentials stay server-side and are never sent to clients.

## Data handling summary

No sign-in and no personal data requested. The connector receives only tool arguments (keywords, categories, slugs). Mwenendo does not receive or store ChatGPT conversations. Standard short-lived technical logs are kept for security and rate limiting.

## Steps in OpenAI

1. ChatGPT Settings → Apps & Connectors → enable Developer mode → Create: name "Mwenendo", MCP URL above, Authentication "No authentication".
2. Test the example prompts in a new chat.
3. For directory submission, use the OpenAI platform app submission form with the fields above, upload the logo, and verify the domain/publisher identity as requested.
