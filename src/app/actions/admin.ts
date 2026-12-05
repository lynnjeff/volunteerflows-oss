"use server";

import type { ActionResult } from "@/lib/action-result";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin";
import { crossesClockChange, zonedToUtc } from "@/lib/dates";
import { friendlyError } from "@/lib/errors";

export type NewEventInput =
  | {
      mode: "repeating";
      title: string;
      location: string;
      description: string;
      startTime: string;
      endTime: string;
      capacity: number;
      days: number[];
      startsOn: string;
      endsOn: string;
      skipDates: string[];
      publish: boolean;
      requestId?: string;
    }
  | {
      mode: "one";
      title: string;
      location: string;
      description: string;
      slots: { title: string; date: string; start: string; end: string; capacity: number }[];
      publish: boolean;
      requestId?: string;
    };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function createEventAction(input: NewEventInput): Promise<ActionResult> {
  const { supabase, tz } = await requireAdmin();
  // Idempotency: the form sends one random id per draft. A retry or double
  // click with the same id returns the event that was already created.
  const rid = input.requestId && UUID_RE.test(input.requestId) ? input.requestId : null;
  const findExisting = async () => {
    if (!rid) return null;
    const { data } = await supabase.from("events").select("id").eq("client_request_id", rid).maybeSingle();
    return (data?.id as string | undefined) ?? null;
  };
  const prior = await findExisting();
  if (prior) return { ok: "Event created.", to: `/admin/events/${prior}` };
  if (!input.title.trim()) return { error: "Add a name." };
  if (input.title.trim().length > 200) return { error: "Names can be at most 200 characters." };
  let id: string | null = null;
  if (input.mode === "repeating") {
    const { data, error } = await supabase.rpc("create_repeating_event", {
      p_title: input.title.trim(),
      p_description: input.description.trim() || null,
      p_location: input.location.trim() || null,
      p_start_time: input.startTime,
      p_end_time: input.endTime,
      p_capacity: input.capacity,
      p_days_of_week: input.days,
      p_starts_on: input.startsOn,
      p_ends_on: input.endsOn,
      p_skip_dates: input.skipDates,
      p_publish: input.publish,
    });
    if (error) return { error: friendlyError(error.message) };
    id = data as string;
  } else {
    if (input.slots.length === 0) return { error: "Add at least one slot." };
    const slots = input.slots.map((s) => ({
      title: s.title.trim() || null,
      start_at: zonedToUtc(s.date, s.start, tz).toISOString(),
      end_at: zonedToUtc(s.date, s.end, tz).toISOString(),
      capacity: s.capacity,
    }));
    const { data, error } = await supabase.rpc("create_one_time_event", {
      p_title: input.title.trim(),
      p_description: input.description.trim() || null,
      p_location: input.location.trim() || null,
      p_slots: slots,
      p_publish: input.publish,
    });
    if (error) return { error: friendlyError(error.message) };
    id = data as string;
  }
  if (rid && id) {
    const { error: tagErr } = await supabase.from("events").update({ client_request_id: rid }).eq("id", id);
    if (tagErr?.code === "23505") {
      // A concurrent submit with the same id won the race: drop this copy, keep theirs.
      const winner = await findExisting();
      if (winner && winner !== id) {
        await supabase.rpc("delete_event", { p_event_id: id });
        id = winner;
      }
    }
  }
  revalidatePath("/admin/events");
  return { ok: input.publish ? "Event published." : "Draft saved.", to: `/admin/events/${id}` };
}

function back(path: string, kind: "err" | "ok", msg: string): ActionResult {
  return kind === "ok" ? { ok: msg, to: path } : { error: msg };
}
const evPath = (fd: FormData) => `/admin/events/${String(fd.get("event_id") ?? fd.get("id"))}`;
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export async function updateEventAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const id = String(fd.get("id"));
  const title = str(fd, "title");
  if (!title) return back(evPath(fd), "err", "Add a name.");
  const { error } = await supabase
    .from("events")
    .update({ title, location: str(fd, "location") || null, description: str(fd, "description") || null })
    .eq("id", id);
  revalidatePath(`/admin/events/${id}`);
  if (error) return back(evPath(fd), "err", friendlyError(error.message));
  return back(evPath(fd), "ok", "Details saved.");
}

export async function setEventStateAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const id = String(fd.get("id"));
  const op = String(fd.get("op"));
  const patch =
    op === "publish" ? { status: "published" }
    : op === "unpublish" ? { status: "draft" }
    : op === "archive" ? { archived_at: new Date().toISOString() }
    : { archived_at: null };
  const { error } = await supabase.from("events").update(patch).eq("id", id);
  revalidatePath(`/admin/events/${id}`);
  revalidatePath("/admin/events");
  if (error) return back(evPath(fd), "err", friendlyError(error.message));
  const done = { publish: "Published.", unpublish: "Moved back to draft.", archive: "Event archived.", unarchive: "Event restored." }[op] ?? "Saved.";
  return back(evPath(fd), "ok", done);
}

export async function deleteEventAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const id = String(fd.get("id"));
  const { error } = await supabase.rpc("delete_event", { p_event_id: id });
  if (error) return back(evPath(fd), "err", friendlyError(error.message));
  revalidatePath("/admin/events");
  return back("/admin/events", "ok", "Event deleted.");
}

export async function editSlotAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const cap = Number(fd.get("capacity"));
  if (!Number.isInteger(cap) || cap < 1 || cap > 500) return back(evPath(fd), "err", "Spots must be between 1 and 500.");
  const { error } = await supabase.rpc("edit_slot", {
    p_slot_id: String(fd.get("slot_id")),
    p_scope: String(fd.get("scope") ?? "one"),
    p_title: str(fd, "title"),
    p_location: str(fd, "location") || null,
    p_start_time: String(fd.get("start")),
    p_end_time: String(fd.get("end")),
    p_capacity: cap,
    p_confirm_move: fd.get("confirm_move") === "on",
  });
  revalidatePath(`/admin/events/${fd.get("event_id")}`);
  if (error) return back(evPath(fd), "err", friendlyError(error.message));
  return back(evPath(fd), "ok", "Slot saved.");
}

export async function archiveSlotAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const restore = fd.get("restore") === "1";
  const { error } = await supabase
    .from("event_slots")
    .update({ archived_at: restore ? null : new Date().toISOString() })
    .eq("id", String(fd.get("slot_id")));
  revalidatePath(`/admin/events/${fd.get("event_id")}`);
  if (error) return back(evPath(fd), "err", friendlyError(error.message));
  return back(evPath(fd), "ok", restore ? "Date restored." : "Date archived.");
}

export async function addSlotAction(fd: FormData) {
  const { supabase, tz, user } = await requireAdmin();
  const date = String(fd.get("date"));
  const cap = Number(fd.get("capacity"));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return back(evPath(fd), "err", "Pick a date.");
  if (!Number.isInteger(cap) || cap < 1 || cap > 500) return back(evPath(fd), "err", "Spots must be between 1 and 500.");
  const { error } = await supabase.from("event_slots").insert({
    org_id: user.org_id,
    event_id: String(fd.get("event_id")),
    title: str(fd, "title"),
    location: str(fd, "location") || null,
    start_at: zonedToUtc(date, String(fd.get("start")), tz).toISOString(),
    end_at: zonedToUtc(date, String(fd.get("end")), tz).toISOString(),
    capacity: cap,
  });
  revalidatePath(`/admin/events/${fd.get("event_id")}`);
  if (error) return back(evPath(fd), "err", friendlyError(error.message));
  return back(evPath(fd), "ok", "Slot added.");
}

// ---------- Series ----------
export async function seriesSkipDateAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const { data, error } = await supabase.rpc("series_skip_date", {
    p_series_id: String(fd.get("series_id")),
    p_date: String(fd.get("date")),
    p_confirm: fd.get("confirm") === "on",
  });
  revalidatePath(evPath(fd));
  if (error) return back(evPath(fd), "err", friendlyError(error.message));
  const d = data as { archived: number; signed_up: number };
  return back(evPath(fd), "ok", `Date skipped${d.archived ? " and its slot archived" : ""}.${d.signed_up ? ` ${d.signed_up} volunteer(s) were signed up — let them know.` : ""}`);
}

export async function seriesExtendAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const { data, error } = await supabase.rpc("series_extend", {
    p_series_id: String(fd.get("series_id")),
    p_new_ends_on: String(fd.get("ends_on")),
  });
  revalidatePath(evPath(fd));
  if (error) return back(evPath(fd), "err", friendlyError(error.message));
  return back(evPath(fd), "ok", `Series extended — ${data} new date(s) added.`);
}

export async function seriesWeekdaysAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const days = fd.getAll("days").map(Number).filter((n) => n >= 1 && n <= 7);
  if (days.length === 0) return back(evPath(fd), "err", "Pick at least one weekday.");
  const { data, error } = await supabase.rpc("series_set_weekdays", {
    p_series_id: String(fd.get("series_id")),
    p_days: days,
    p_confirm: fd.get("confirm") === "on",
  });
  revalidatePath(evPath(fd));
  if (error) return back(evPath(fd), "err", friendlyError(error.message));
  const d = data as { archived: number; restored: number; created: number; signed_up: number };
  return back(evPath(fd), "ok", `Weekdays updated: ${d.created + d.restored} date(s) added, ${d.archived} archived.${d.signed_up ? ` ${d.signed_up} volunteer(s) were signed up on removed days — let them know.` : ""}`);
}

// ---------- Attendance ----------
function attPath(fd: FormData) {
  return `/admin/events/${fd.get("event_id")}/slots/${fd.get("slot_id")}`;
}

export async function markAllCompletedAction(fd: FormData) {
  const { supabase, tz } = await requireAdmin();
  const slotId = String(fd.get("slot_id"));
  const { data: slot } = await supabase.from("event_slots").select("start_at,end_at").eq("id", slotId).maybeSingle();
  if (!slot) return back(attPath(fd), "err", "Slot not found.");
  let patch: Record<string, unknown> = { status: "completed" };
  if (crossesClockChange(slot.start_at, slot.end_at, tz)) {
    const hours = Number(fd.get("dst_hours"));
    if (fd.get("dst_ok") !== "on" || !Number.isFinite(hours) || hours < 0 || hours > 24) {
      return back(attPath(fd), "err", "The clocks change during this slot. Confirm the hours to credit (0–24) and tick the box.");
    }
    patch = { status: "completed", hours_earned: Math.round(hours * 100) / 100, override_reason: "Clock change (DST) confirmed" };
  }
  const { error } = await supabase.from("signups").update(patch).eq("slot_id", slotId).eq("status", "signed_up");
  revalidatePath(attPath(fd));
  if (error) return back(attPath(fd), "err", friendlyError(error.message));
  return back(attPath(fd), "ok", "Everyone signed up is marked completed.");
}

export async function setSignupStatusAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const status = String(fd.get("status"));
  if (!["signed_up", "completed", "no_show", "canceled"].includes(status)) return back(attPath(fd), "err", "Unknown status.");
  const { error } = await supabase
    .from("signups")
    .update({ status, hours_earned: null, override_reason: null, overridden_by: null, overridden_at: null })
    .eq("id", String(fd.get("signup_id")));
  revalidatePath(attPath(fd));
  if (error) return back(attPath(fd), "err", friendlyError(error.message));
  return back(attPath(fd), "ok", "Status updated.");
}

export async function editHoursAction(fd: FormData) {
  const { supabase } = await requireAdmin();
  const hours = Number(fd.get("hours"));
  const reason = str(fd, "reason");
  const def = Number(fd.get("default_hours"));
  if (!Number.isFinite(hours) || hours < 0 || hours > 24) return back(attPath(fd), "err", "Hours must be between 0 and 24.");
  if (Number.isFinite(def) && Math.abs(hours - def) >= 1 && reason.length < 3) {
    return back(attPath(fd), "err", "Add a reason when hours differ from the slot length by an hour or more.");
  }
  if (reason.length > 500) return back(attPath(fd), "err", "Keep the reason under 500 characters.");
  const { error } = await supabase
    .from("signups")
    .update({ status: "completed", hours_earned: Math.round(hours * 100) / 100, override_reason: reason || null })
    .eq("id", String(fd.get("signup_id")));
  revalidatePath(attPath(fd));
  if (error) return back(attPath(fd), "err", friendlyError(error.message));
  return back(attPath(fd), "ok", "Hours saved.");
}
