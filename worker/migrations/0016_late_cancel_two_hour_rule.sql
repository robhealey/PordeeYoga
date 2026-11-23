-- Cancellation rule rewrite: members must give 2 hours' notice when a class is at exactly its
-- minimum or is full; otherwise cancelling is free (see worker/lib/bookings.ts
-- cancellationPenaltyApplies). Replaces the old 90-minute "would leave one person" window.
DELETE FROM app_settings WHERE key = 'solo_spot_cancel_window_minutes';
INSERT OR REPLACE INTO app_settings (key, value) VALUES ('late_cancel_window_minutes', '120');
