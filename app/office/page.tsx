import LiveOfficeFloor from "@/components/LiveOfficeFloor";
import OfficeDashboard from "@/components/OfficeDashboard";

export const dynamic = "force-dynamic";

export default function OfficePage() {
  return <>
    <OfficeDashboard />
    <LiveOfficeFloor />
  </>;
}
