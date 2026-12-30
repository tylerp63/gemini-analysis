import { EmptyState } from "@/components/ui/empty-state";
import { LinkButton } from "@/components/ui/button";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main id="main" className="page grid min-h-dvh place-items-center py-16">
      <EmptyState
        as="h1"
        title="Page not found"
        description="The link may be old, or the page may have been removed."
        action={<LinkButton href="/">Go to the home page</LinkButton>}
      />
    </main>
  );
}
