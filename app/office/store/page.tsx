import type { Metadata } from "next";
import OwnerStoreDashboard from "@/components/store/OwnerStoreDashboard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "إدارة المتجر والهوامش",
};

export default function OfficeStorePage() {
  return <OwnerStoreDashboard />;
}
