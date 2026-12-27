import type { Metadata } from "next";
import OwnerStoreDashboard from "@/components/store/OwnerStoreDashboard";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "مركز إدارة المتجر والمالية (شوبيفاي)",
};

export default function OfficeStorePage() {
  return <OwnerStoreDashboard />;
}
