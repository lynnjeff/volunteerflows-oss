import type { Metadata } from "next";
import { LegalPage } from "@/components/LegalPage";
import { PRIVACY_POLICY } from "@/lib/legal-content";

export const metadata: Metadata = { title: "Privacy Policy · VolunteerFlows" };

export default function PrivacyPage() {
  return <LegalPage doc={PRIVACY_POLICY} />;
}
