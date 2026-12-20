-- Queued overnight 19/20 Dec 2026 (no database writes overnight). Run in the morning with John's OK.
-- release_notes.changes is jsonb: the lines go in as a JSON array (to_jsonb), like the existing rows.
-- No deal numbers in the text: release notes can be read with the public key (see the report).
insert into public.release_notes (version, changes, released_at) values ('3.66', to_jsonb(array[
 'Opening an order no longer shows "Unsaved" when nothing has been changed. Before, about a third of orders did, either straight away or after looking at the Invoice tab.',
 'A tab left open now shows the pulsing warning sign by the logo when a newer version has been published; click it to refresh. This had stopped working when the app moved to its new home.',
 'Cancelled deals keep the vessel and contact details they had, instead of picking up later changes to the vessel or contact records when opened.',
 'Undoing a status change back to Cancelled now asks why it was cancelled, if no reason has been given yet.',
 'The invoice date, and due dates worked out from it, now follow London time, like other dates on correspondence.',
 'Help text now uses the tab names (Details, Nominate) instead of the old page names.',
 'Saving a deal no longer drops its link to a vessel, port, supplier or product that has been renamed since, so it stays in that vessel''s or supplier''s list of deals. Three invoiced deals would have been affected.'
]), '2026-12-19 22:47:00+00');
