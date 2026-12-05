import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { TERMS_OF_USE } from "@/lib/legal-content";

export const metadata: Metadata = { title: "Terms of Use · VolunteerFlows" };

export default function TermsPage() {
  return <LegalPage doc={TERMS_OF_USE} />;
}
