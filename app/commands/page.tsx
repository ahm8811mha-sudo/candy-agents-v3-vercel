import ChairmanCommandBoard from "@/components/ChairmanCommandBoard";

export const dynamic = "force-dynamic";

export default async function CommandsPage({searchParams}:{searchParams:Promise<{assignee?:string}>}) {
  return <ChairmanCommandBoard initialAssignee={(await searchParams).assignee} />;
}
