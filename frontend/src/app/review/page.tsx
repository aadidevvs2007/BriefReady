import type { Metadata } from "next";
import { ClientReviewPortal } from "@/components/review/ClientReviewPortal";

export const metadata: Metadata = {
  title: "Client Scope Review — BriefReady",
  description:
    "Scoped client review portal for inspecting and responding to an allowlisted project scope snapshot.",
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
  referrer: "no-referrer",
};

export default function ClientReviewPage() {
  return <ClientReviewPortal />;
}
