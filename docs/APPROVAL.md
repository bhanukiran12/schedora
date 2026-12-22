# Approval before booking

Added 22 December 2026 for Schedora Private, the elite-access positioning. An event type with **Review each request before it is confirmed** turns invitee bookings into requests. Bookings a host makes with "Schedule for someone" never need approval.

## How a request moves

| Step | Booking | Time | Emails |
| --- | --- | --- | --- |
| Invitee sends a request | `status = pending`, `approval_status = requested`, `hold_expires_at` = decision deadline | Held for every host involved, exactly like a checkout hold | Invitee: "Request received" with a withdraw link. Hosts: "Request to review" with answers and a link to Meetings → Requests |
| Host approves a free request | `confirmed`, `approved` | Booked | The normal confirmation, reminders and workflows, with a **new** manage link |
| Host approves a paid request | `pending`, `approved`, `payment_status = pending` | Held for up to 12 hours, never past the start | Invitee: "Accepted: complete payment" with a new manage link; payment confirms it as usual |
| Host declines | `canceled` by host, `declined` | Released | Invitee: "Request not accepted", with the host's optional message |
| Nobody decides in time | `canceled` by system, `expired` | Released by the worker | Invitee: "Request not confirmed" |
| Invitee withdraws | `canceled` by invitee | Released | Hosts: "Request withdrawn" |

Approval replaces the manage token so the confirmation or payment email carries the only working link; the link from the request email then shows "This link is not valid".

## Rules

- Decision deadline: `approval_hours` (1–168, default 48) after the request, or earlier so a decision still comes before the start. For paid event types the deadline also leaves the provider's checkout hold (20 minutes with Razorpay, 15 otherwise) before the start.
- Availability: approval event types only offer times at least 30 minutes away (plus the checkout hold for paid ones), so every request has time for a decision.
- A request cannot be paid, rescheduled or confirmed by a payment callback until it is approved (`409 awaiting_approval`).
- A paid request can only be approved while a payment provider for its currency is connected (`409 payments_unavailable`) and while enough time remains to pay (`409 too_late_to_pay`).
- Requests count toward the monthly booking allowance when they are made.
- Managed templates can lock "requires approval"; the time to decide follows the lock.

## Not built yet

VIP contacts who skip approval, proposing other times from the inbox, an assistant role, and webhook or Flow events for requests.
