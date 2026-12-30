import { AuthFrame } from "./auth-frame";
import { LinkButton } from "@/components/ui";

/** Shown to someone under the minimum age. There is no way back to the question from here. */
export function Blocked() {
  return (
    <AuthFrame title="We cannot create an account for you">
      <p className="text-muted" role="status">
        That follows from the date of birth you entered. We did not save it, and no account was kept.
      </p>
      <p className="text-muted">You can still look through the sample match.</p>
      <LinkButton href="/sample" variant="secondary" className="justify-self-start">
        Open the sample match
      </LinkButton>
    </AuthFrame>
  );
}
