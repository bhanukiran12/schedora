-- Approval before booking (Schedora Private). Additive: older releases ignore all of it.
-- event_types.requires_approval: invitee bookings become requests that hold the time until a host
-- approves or declines them, or until approval_hours pass. Host bookings never need approval.
ALTER TABLE event_types ADD COLUMN requires_approval INTEGER NOT NULL DEFAULT 0;
ALTER TABLE event_types ADD COLUMN approval_hours INTEGER NOT NULL DEFAULT 48;
-- A request keeps bookings.status = 'pending' (the time is held, as during checkout) with
-- approval_status = 'requested'. 'approved' bookings continue to payment or confirmation.
ALTER TABLE bookings ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'none' CHECK (approval_status IN ('none', 'requested', 'approved', 'declined', 'expired'));
ALTER TABLE bookings ADD COLUMN decided_at INTEGER;
ALTER TABLE bookings ADD COLUMN decided_by TEXT;
CREATE INDEX bookings_requests ON bookings (workspace_id, approval_status, hold_expires_at) WHERE approval_status = 'requested';
