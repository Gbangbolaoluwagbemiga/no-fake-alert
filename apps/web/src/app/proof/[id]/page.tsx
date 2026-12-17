import type { Metadata } from "next";
import { ProofReceipt } from "@/components/app/proof-receipt";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return { title: `Proof receipt · deal #${id}`, description: "What was proven about this naira payment, and what was never sent or published." };
}

export default async function ProofPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ProofReceipt id={id} />;
}
