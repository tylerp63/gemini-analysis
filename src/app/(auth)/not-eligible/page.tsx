import type { Metadata } from "next";
import { Blocked } from "../_components/blocked";

export const metadata: Metadata = { title: "No account created", robots: { index: false } };

export default function NotEligiblePage() {
  return <Blocked />;
}
