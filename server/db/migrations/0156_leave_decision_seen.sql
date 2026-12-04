-- „Rückmeldung zu deinem Urlaubsantrag“ leaves „Offen für dich“ once the employee opened „Mein Urlaub“ after the
-- decision (not only after 14 days): when that was, per request. Existing decisions stay unseen (null); the 14 days
-- still end them.
ALTER TABLE `leave_requests` ADD `decision_seen_at` text;
