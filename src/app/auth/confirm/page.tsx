import type { Metadata } from "next";
import { confirmEmailLink } from "@/app/(auth)/_lib/actions";
import { AuthFrame } from "@/app/(auth)/_components/auth-frame";
import { SubmitButton } from "@/app/(auth)/_components/submit-button";
import { LinkButton } from "@/components/ui";

export const metadata: Metadata = { title: "Finish signing in", robots: { index: false } };

const text = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

export default async function ConfirmPage({ searchParams }: PageProps<"/auth/confirm">) {
  const params = await searchParams;
  const tokenHash = text(params.token_hash);

  if (!tokenHash) {
    return (
      <AuthFrame title="This link is not complete">
        <p className="text-muted">Open the link in the email again, or ask for a new one.</p>
        <LinkButton href="/login">Go to log in</LinkButton>
      </AuthFrame>
    );
  }
  return (
    <AuthFrame title="Finish signing in">
      <p className="text-muted">Your email address is confirmed when you continue.</p>
      <form action={confirmEmailLink} className="grid">
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={text(params.type)} />
        <input type="hidden" name="next" value={text(params.next)} />
        <SubmitButton size="lg">Continue</SubmitButton>
      </form>
    </AuthFrame>
  );
}
