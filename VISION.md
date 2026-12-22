# Schedora product vision
Version 1.1 · 22 December 2026 · Working product direction (repositioned for elite access; see [Positioning](docs/POSITIONING_ELITE_2026_12_22.md))

## Vision
Your time, by invitation. Schedora sells time and status to people whose time is in demand: it screens who gets their time, protects their hours and prepares every conversation, through three distinct products that work together.

## Product family
| Brand | Purpose | Planned public address |
| --- | --- | --- |
| Schedora | Suite discovery, shared account and commercial relationship | schedora.in |
| Meet by Schedora | Appointment scheduling | meet.schedora.in |
| Forms by Schedora | Forms and intake | forms.schedora.in |
| Flow by Schedora | Event-driven automation | flow.schedora.in |

Names, symbols and color families are approved. Subdomains are the planned experience, not evidence that DNS or hosting is configured. Earlier book.schedora.in references remain compatibility considerations. Do not change the primary domain spelling.

## People and problem
Audience (chosen 22 December 2026, not yet validated): first, elite professionals who sell expensive time, such as top consultants, senior advisors, well-known coaches and mentors; later, executives, founders, investors and public figures, and the assistants who run their calendars. Validate through interviews before claiming market fit.
- Their time is requested by more people than they can see, and unscreened requests waste it.
- They want their availability to feel private and selective, not open to anyone with a link.
- They, or their assistants, need every conversation prepared and followed up without copying information by hand.
- Invitees still need a clear, mobile-friendly way to request and confirm a time.

## Promise and principles
1. Each product delivers value independently.
2. One Schedora account and workspace connect the family.
3. Use plain language, visible time zones, accessible interfaces and clear status.
4. Never present a preview, queued action or failed request as a completed real-world action.
5. Collect only necessary information and make optional analytics a choice. Discretion is part of the product: privacy defaults are strict.
6. Status must be earned honestly: scarcity only from real availability, no invented testimonials or customer counts.
7. Build original experiences informed by public workflows; do not copy proprietary code or assets.

## Commercial direction
Support individual product subscriptions, a Suite bundle and a premium Schedora Private tier for elite customers. Price on the value of the customer's time rather than below competitors. One billing relationship grants server-verified product entitlements. Base plan monthly prices are marked as owner-approved on 10 November 2026 in `backend/src/billing/plans.mjs`. Schedora Private pricing, quotas, payment provider, trial rules, a possible fee on paid bookings and regional tax handling are undecided. Do not publish invented prices.

## Delivery strategy
Start with a reliable Meet booking experience, establish shared identity and data ownership, then deliver persisted Forms and a small reliable Flow engine. For elite access, the proposed next features are approval before booking, VIP tiers, an assistant role, custom domains, a premium look and stricter privacy defaults; none is built yet. Finish the security review and legal operator details before selling to elite buyers.

## Success measures
Measure activation, successful booking completion, abandoned booking steps, scheduling conflicts, form completion, automation delivery and retention. Establish numeric targets after baseline evidence. No business outcomes have yet been measured.

## Boundaries
The product now persists bookings, form responses and workflow runs, with accounts, roles and test-mode billing, and is prepared for Vercel + Render deployment. It is not yet a commercial service: it is undeployed, has no connected email or payment provider, no legal operator details and no pilot evidence. See [Launch status](LAUNCH.md).

