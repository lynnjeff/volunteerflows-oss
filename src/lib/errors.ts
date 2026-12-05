/** Turn database / RPC errors into plain sentences for admins and parents. */
const MAP: [RegExp, string][] = [
  [/manual_hours_hours_range/i, "Manual hours must be more than 0 and at most 200."],
  [/manual_hours_parent_limits/i, "Hours must be more than 0 and at most 24, with a date and what you did."],
  [/manual_hours_activity_len/i, "Say what you did (3–120 characters)."],
  [/manual_hours_parent_note_len/i, "Keep the note under 500 characters."],
  [/manual_hours_reject_reason/i, "Add a reason for rejecting (3–500 characters)."],
  [/manual_hours_audit|audit trail can't be changed/i, "The hours history can't be changed."],
  [/manual_hours_note_len/i, "Add a short note (3–500 characters)."],
  [/manual_hours_user_same_org/i, "That volunteer isn't in your school."],
  [/capacity_max|Spots must be between/i, "Spots must be between 1 and 500."],
  [/capacity_check|capacity > 0|capacity_positive/i, "Spots must be at least 1."],
  [/duration_max/i, "A slot can be at most 12 hours long."],
  [/end_after_start|end_at > start_at|End must be after start/i, "End time must be after the start time."],
  [/title_len/i, "Names can be at most 200 characters."],
  [/location_len/i, "Places can be at most 200 characters."],
  [/description_len/i, "Descriptions can be at most 4,000 characters."],
  [/hours_max/i, "Hours can be at most 24 for one slot."],
  [/reason_len/i, "Keep the reason under 500 characters."],
  [/hours.*(>= 0|nonneg)/i, "Hours must be 0 or more."],
  [/ends_on|400 days/i, "A series can run at most 400 days."],
  [/signups_one_active_per_user_slot/i, "You're already signed up for this slot."],
  [/violates foreign key constraint/i, "This is still linked to volunteer sign-ups, so it can't be removed. Archive it instead."],
  [/Admins only|permission denied|row-level security/i, "You don't have permission to do that."],
];

export function friendlyError(msg: string | null | undefined): string {
  const m = msg ?? "";
  for (const [re, text] of MAP) if (re.test(m)) return text;
  // Our own RAISE EXCEPTION messages are already plain sentences.
  if (m && !/violates|relation|constraint|syntax|column|function|null value/i.test(m)) return m;
  return "Something went wrong saving that. Please check the values and try again.";
}
