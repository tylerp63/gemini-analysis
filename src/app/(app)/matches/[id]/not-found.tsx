import { EmptyState, LinkButton } from "@/components/ui";

export default function MatchNotFound() {
  return (
    <main id="main" className="page py-12">
      <EmptyState
        as="h1"
        title="We could not find that match"
        description="It may have been deleted, or it belongs to another account."
        action={<LinkButton href="/matches">Back to matches</LinkButton>}
      />
    </main>
  );
}
