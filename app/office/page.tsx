import Headquarters from "@/components/hq/Headquarters";
import {viewFor} from "@/components/hq/presentation";
export const dynamic = "force-dynamic";

export default async function OfficePage({searchParams}:{searchParams:Promise<{view?:string;desk?:string}>}) {
  const {view,desk}=await searchParams;
  return <Headquarters initialMode={viewFor(view)} initialDesk={typeof desk==="string"?desk:""} />;
}
