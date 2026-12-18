import type { Metadata } from "next";
import { AlertReceipt } from "@/components/app/alert-receipt";

export const metadata: Metadata = {
  title: "Payment receipt",
  description: "A bank alert proven with zero knowledge and checked against Stellar in your browser.",
};

export default async function ReceiptPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <AlertReceipt id={id} />;
}
