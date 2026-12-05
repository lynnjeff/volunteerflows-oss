"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { consentAccepted, consentRefusal } from "@/lib/consent";
import { recordConsent } from "@/lib/consent-record";

export type ChildInput = {
  first_name: string;
  grade?: string;
  classroom?: string;
};

export async function completeRegistration(formData: FormData) {
  // The agreement checkbox is required on the server too (the button being disabled is only a convenience).
  const consent = formData.get("consent");
  if (!consentAccepted(consent)) return { error: consentRefusal(consent) };

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect("/login");
  }

  const fullName = String(formData.get("full_name") ?? "").trim();
  const phoneRaw = String(formData.get("phone") ?? "").trim();
  const phone = phoneRaw.length ? phoneRaw : null;

  const childNames = formData.getAll("child_first_name").map((v) => String(v).trim());
  const childGrades = formData.getAll("child_grade").map((v) => String(v).trim());
  const childRooms = formData.getAll("child_classroom").map((v) => String(v).trim());

  const children: ChildInput[] = childNames
    .map((first_name, i) => ({
      first_name,
      grade: childGrades[i] || undefined,
      classroom: childRooms[i] || undefined,
    }))
    .filter((c) => c.first_name.length > 0);

  if (!fullName) {
    return { error: "Please enter your full name." };
  }
  if (children.length < 1) {
    // Adults who joined a family via its link inherit the family's children.
    const { data: famRow } = await supabase.rpc("my_family");
    const famId = (famRow as { id?: string } | null)?.id ?? "00000000-0000-0000-0000-000000000000";
    const { data: famKids } = await supabase.from("children").select("id").eq("family_id", famId).limit(1);
    if (!famKids?.length) return { error: "Add at least one child (first name)." };
  }

  const { data: appUser, error: userErr } = await supabase
    .from("app_users")
    .select("*")
    .eq("auth_user_id", user.id)
    .single();

  if (userErr || !appUser) {
    return { error: "Membership not found. Open your invite link again." };
  }

  // Record the agreement BEFORE anything is written, so a failed record leaves nothing half-done and the parent can simply retry.
  const rec = await recordConsent(supabase, "registration");
  if (!rec.ok) return { error: rec.error };

  const { error: updErr } = await supabase
    .from("app_users")
    .update({
      full_name: fullName,
      phone,
      registration_complete: true,
    })
    .eq("id", appUser.id);

  if (updErr) {
    return { error: updErr.message };
  }

  for (const child of children) {
    // Atomic child + link (see migration 005).
    const { error: childErr } = await supabase.rpc("add_my_child", {
      p_first_name: child.first_name,
      p_grade: child.grade ?? null,
      p_classroom: child.classroom ?? null,
    });
    if (childErr) {
      return { error: childErr.message };
    }
  }

  revalidatePath("/");
  redirect("/");
}
