import { CreateOrgForm } from "@/components/CreateOrgForm";
import { PoweredByCredit } from "@/components/PoweredByCredit";

export const dynamic = "force-dynamic";

export default function StartPage() {
  return (
    <div className="app-frame no-tabs">
      <header className="appbar"><span className="school">Get started</span></header>
      <main id="main" className="content login-pad" tabIndex={-1}>
        <CreateOrgForm />
      </main>
      <PoweredByCredit />
    </div>
  );
}
