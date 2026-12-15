import type { Metadata } from "next";
import { TestBankView } from "@/components/app/testbank-view";

export const metadata: Metadata = { title: "TestBank", description: "Make a DKIM-signed TestBank alert, check it, and prove it in your browser." };

export default function TestBankPage() {
  return <TestBankView />;
}
