# Schedora positioning: elite access

Decision · 22 December 2026 · Chosen by the owner; customer demand and prices still unvalidated

This document replaces the audience and positioning in [Suite strategy](SUITE_STRATEGY_2026_10_27.md) and [Sales and client meetings MVS](MVS_SALES_CLIENT_MEETINGS.md). Security, reliability, privacy and release gates in [Launch status](../LAUNCH.md) stay in force.

## Decision

Schedora sells **time** and **status** to people whose time is in demand.

- **Time:** nobody reaches their calendar without answering their questions first, assistants can book on their behalf, every conversation arrives prepared, and follow-up happens without manual handoffs.
- **Status:** private and one-time links, limited hours, paid sessions and a discreet page signal that their time is not open to everyone.

Promise: **Your time, by invitation.**

## Audience

| Order | Buyer | Why this order |
| --- | --- | --- |
| 1 | Elite professionals who sell expensive time: top consultants, senior advisors, well-known coaches and mentors, high-end designers and architects | They decide for themselves, buy quickly, and paid bookings already work |
| 2 | Executives, founders, investors and public figures, and the assistants or chiefs of staff who run their calendars | Larger tickets, but slower sales; needs approval before booking and an assistant role first |

Leave out health practitioners at first, because their intake would hold health data.

## Message hierarchy

| Surface | Message |
| --- | --- |
| Suite headline | Your time. By invitation. |
| Suite explanation | Screen every request with your own questions, share private booking links and arrive prepared. |
| Meet | Your time, by invitation. Private and one-time links, paid sessions, limits and buffers. |
| Forms | Screen first. Then decide. |
| Flow | The follow-up, handled. |

Copy rules: no invented testimonials, client names or customer counts; no unmeasured time-saved figures; scarcity (for example slots left) only when it comes from real availability; never imply a feature that is not built.

## What already supports it

Hidden one-time links with expiry, booking on behalf of others, priority round robin and routing known contacts to their owner, routing forms that screen and pre-fill, branded booking pages, meeting preparation with optional AI briefs and recaps, paid bookings (host's own Razorpay or Stripe account), OpenID Connect single sign-on and an audit log. See [Parity matrix](PARITY_MATRIX.md).

## Proposed follow-up features (not built, need owner approval)

1. **Approval before booking:** requests wait in an inbox for approve or decline before a time is confirmed.
2. **VIP tiers:** chosen contacts see reserved or better slots.
3. **Assistant role:** a delegate role with its own permissions in [Authorization](AUTHORIZATION.md).
4. **Custom domains:** booking pages on the host's own domain.
5. **Premium look:** a discreet theme for public pages within the approved brand.
6. **Stricter privacy defaults:** less data collected, shorter retention, no invitee names shown publicly.
7. **White-glove setup:** guided onboarding for the first customers.

## Pricing direction

Move away from the earlier "at least 20% below competitors" hypothesis. Add a premium **Schedora Private** tier, priced against what one session earns or against an assistant's time, with simpler plans below it. Whether to add a Schedora fee on paid bookings is open; [Razorpay](RAZORPAY.md) currently says no additional Schedora charge. The Meet, Forms, Flow and Suite monthly prices in `backend/src/billing/plans.mjs` are marked as owner-approved on 10 November 2026 and stay as they are; Schedora Private has no price yet. See [Pricing worksheet](PRICING_WORKSHEET.md).

## Before selling to elite buyers

Deploy, finish the security review, add the legal operator details and monitoring, and run interviews with the first audience. Trust is what these buyers pay for.
