import { siteOrigin } from "@/lib/site-url";
import { LegalFooter } from "@/components/LegalFooter";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { FamilyInvite } from "@/components/FamilyInvite";
import { fmtHours } from "@/lib/format";
import type { MyFamily } from "@/lib/types";
import { leaveFamilyAction, renameFamilyAction, resetFamilyCodeAction } from "@/app/actions/family";
import { ActionForm } from "@/components/ActionForm";
import { AppShell } from "@/components/AppShell";
import { InstallPrompt } from "@/components/InstallPrompt";
import { ThemeToggle } from "@/components/ThemeToggle";
import { getMembership } from "@/lib/membership";
import { createClient } from "@/lib/supabase/server";
import { SignOutButton } from "@/components/SignOutButton";
import { ConfirmSubmit } from "@/components/ConfirmSubmit";
import { addChildAction, removeChildAction, updateChildAction, updateProfileAction } from "@/app/actions/profile";

export const dynamic = "force-dynamic";

type Child = { id: string; first_name: string; grade: string | null; classroom: string | null };

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ ok?: string; err?: string }>;
}) {
  const membership = await getMembership();
  if (!membership) redirect("/login");
  if (!membership.user.registration_complete) redirect("/register");
  const sp = await searchParams;
  const me = membership.user;

  const supabase = await createClient();
  const { data: famData } = await supabase.rpc("my_family");
  const fam = (famData ?? null) as MyFamily | null;
  const kidsQ = supabase.from("children").select("id, first_name, grade, classroom");
  const { data: kidRows } = await (fam ? kidsQ.eq("family_id", fam.id) : kidsQ.eq("id", "00000000-0000-0000-0000-000000000000"));
  const kids = ((kidRows ?? []) as Child[]).sort((a, b) => a.first_name.localeCompare(b.first_name));
  const h = await headers();
  const inviteUrl = fam ? `${siteOrigin(h)}/invite/family/${fam.invite_code}` : "";

  return (
    <AppShell schoolName={membership.org?.name} isAdmin={me.role === "admin"}>
      <h1 className="page-title">Profile</h1>
      {sp.err ? <div className="profile-msg err" role="alert">{sp.err}</div> : null}

      <section className="profile-section">
        <h2>Your details</h2>
        <ActionForm action={updateProfileAction}>
          <div className="field">
            <label htmlFor="full_name">Full name</label>
            <input id="full_name" name="full_name" className="input-el" defaultValue={me.full_name ?? ""} required maxLength={120} autoComplete="name" />
          </div>
          <div className="field">
            <label htmlFor="phone">Phone <span className="opt">Optional</span></label>
            <input id="phone" name="phone" type="tel" className="input-el" defaultValue={me.phone ?? ""} maxLength={40} autoComplete="tel" />
          </div>
          <div className="field">
            <label>Email <span className="opt">From your sign-in</span></label>
            <div className="profile-ro">{me.email}</div>
          </div>
          <button type="submit" className="btn btn-primary">Save details</button>
        </ActionForm>
      </section>

      {fam ? (
        <section className="profile-section">
          <h2>Family</h2>
          <ActionForm action={renameFamilyAction}>
            <div className="field">
              <label htmlFor="fam-name">Family name</label>
              <input id="fam-name" name="name" className="input-el" defaultValue={fam.name} required maxLength={80} />
            </div>
            <button type="submit" className="btn btn-secondary">Save family name</button>
          </ActionForm>
          <div className="field" style={{ marginTop: "var(--s-4)" }}>
            <label>Adults</label>
            <ul className="fam-members">
              {fam.members.map((m) => (
                <li key={m.id}><b>{m.id === me.id ? `${m.full_name || m.email} (you)` : m.full_name || m.email}</b><span>{m.email}</span></li>
              ))}
            </ul>
          </div>
          {Number(fam.carryover_hours) > 0 ? (
            <p className="hint">{fmtHours(Number(fam.carryover_hours))} h carried over is added to your goal{fam.carryover_note ? ` (${fam.carryover_note})` : ""}.</p>
          ) : null}
          <div className="field">
            <label>Invite another adult</label>
            <p className="hint">Anyone with this link can join your family, see its children and hours, and log hours toward your shared goal.</p>
            <FamilyInvite url={inviteUrl} />
          </div>
          <ActionForm action={resetFamilyCodeAction}>
            <button type="submit" className="btn btn-text" data-confirm="Make a new link? The current link will stop working.">Make a new link</button>
          </ActionForm>
          {fam.members.length > 1 ? (
            <ActionForm action={leaveFamilyAction}>
              <button type="submit" className="btn btn-text danger-text" data-danger="1" data-confirm-label="Leave" data-confirm="Leave this family? Hours already logged stay with the family.">Leave family</button>
            </ActionForm>
          ) : null}
        </section>
      ) : null}

      <section className="profile-section">
        <h2>Children</h2>
        {kids.length === 0 ? <p className="profile-ro">No children linked yet.</p> : null}
        {kids.map((c) => (
          <div key={c.id} className="card child-card">
          <ActionForm action={updateChildAction}>
            <input type="hidden" name="child_id" value={c.id} />
            <div className="field">
              <label htmlFor={`fn-${c.id}`}>First name</label>
              <input id={`fn-${c.id}`} name="first_name" className="input-el" defaultValue={c.first_name} required maxLength={80} />
            </div>
            <div className="row2">
              <div className="field">
                <label htmlFor={`gr-${c.id}`}>Grade <span className="opt">Optional</span></label>
                <input id={`gr-${c.id}`} name="grade" className="input-el" defaultValue={c.grade ?? ""} maxLength={40} />
              </div>
              <div className="field">
                <label htmlFor={`cl-${c.id}`}>Classroom <span className="opt">Optional</span></label>
                <input id={`cl-${c.id}`} name="classroom" className="input-el" defaultValue={c.classroom ?? ""} maxLength={80} />
              </div>
            </div>
            <button type="submit" className="btn btn-secondary">Save {c.first_name}</button>
          </ActionForm>
          <ActionForm action={removeChildAction}>
            <input type="hidden" name="child_id" value={c.id} />
            <input type="hidden" name="first_name" value={c.first_name} />
            <ConfirmSubmit className="btn btn-text danger-text" message={`Remove ${c.first_name} from your family? Your volunteer hours are not affected.`}>
              Remove {c.first_name}
            </ConfirmSubmit>
          </ActionForm>
          </div>
        ))}

        <ActionForm action={addChildAction} className="card child-card">
          <div className="field">
            <label htmlFor="new-fn">Add a child</label>
            <input id="new-fn" name="first_name" className="input-el" placeholder="First name" required maxLength={80} />
          </div>
          <div className="row2">
            <div className="field">
              <label htmlFor="new-gr">Grade <span className="opt">Optional</span></label>
              <input id="new-gr" name="grade" className="input-el" maxLength={40} />
            </div>
            <div className="field">
              <label htmlFor="new-cl">Classroom <span className="opt">Optional</span></label>
              <input id="new-cl" name="classroom" className="input-el" maxLength={80} />
            </div>
          </div>
          <button type="submit" className="btn btn-dashed">Add child</button>
        </ActionForm>
      </section>
      <section className="profile-section">
        <h2>Appearance</h2>
        <ThemeToggle />
        <p className="hint">Saved on this device. System follows your phone or computer setting.</p>
      </section>
      <InstallPrompt variant="section" />
      <SignOutButton />
      <LegalFooter credit={false} />
    </AppShell>
  );
}
