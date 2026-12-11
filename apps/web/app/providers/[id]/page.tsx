import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeliveryRecordCard } from "../../../components/account/DeliveryRecordCard";
import { ProviderDetail } from "../../../components/providers/ProviderDetail";
import { providerProfile } from "../../../lib/providers/catalog";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const profile = providerProfile(id);
  if (profile === null) return { title: "Provider not found · Pennysia" };
  return {
    title: `${profile.name} · Providers · Pennysia`,
    description: profile.summary,
  };
}

export default async function ProviderDetailPage({ params }: Props) {
  const { id } = await params;
  const profile = providerProfile(id);
  if (profile === null) notFound();
  return (
    <main id="main" tabIndex={-1}>
      <ProviderDetail profile={profile} />
      <DeliveryRecordCard provider={profile.id} />
    </main>
  );
}
