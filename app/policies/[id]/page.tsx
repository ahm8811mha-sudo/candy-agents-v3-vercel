import PolicyDetail from "@/components/PolicyDetail";

export const dynamic = "force-dynamic";

export default async function PolicyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <PolicyDetail id={decodeURIComponent(id)} />;
}
