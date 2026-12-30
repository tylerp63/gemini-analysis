import Link from "next/link";
import { Checkbox } from "@/components/ui";

const link = "font-medium underline underline-offset-2";

export function TermsCheckbox({
  checked,
  onChange,
  error,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  error?: string | null;
}) {
  return (
    <Checkbox
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      error={error}
      label={
        <>
          I accept the{" "}
          <Link href="/terms" target="_blank" className={link}>
            terms
          </Link>{" "}
          and the{" "}
          <Link href="/acceptable-use" target="_blank" className={link}>
            acceptable use rules
          </Link>
          , and I have read the{" "}
          <Link href="/privacy" target="_blank" className={link}>
            privacy policy
          </Link>
          .
        </>
      }
    />
  );
}
