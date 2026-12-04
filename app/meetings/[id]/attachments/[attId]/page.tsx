import AttachmentView from "@/components/AttachmentView";

export const dynamic = "force-dynamic";

export default async function AttachmentPage({ params }: { params: Promise<{ id: string; attId: string }> }) {
  const { id, attId } = await params;
  return <AttachmentView meetingId={decodeURIComponent(id)} attachmentId={decodeURIComponent(attId)} />;
}
