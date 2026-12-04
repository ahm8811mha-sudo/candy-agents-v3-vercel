import MeetingsBoard from "@/components/MeetingsBoard";
import MeetingsRoom from "@/components/MeetingsRoom";

export const dynamic = "force-dynamic";

export default function MeetingsPage() {
  return <>
    <MeetingsBoard />
    <MeetingsRoom />
  </>;
}
