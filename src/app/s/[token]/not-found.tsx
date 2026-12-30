import { EmptyState, LinkButton } from "@/components/ui";

export default function SharedNotFound() {
  return (
    <main id="main" className="page py-12">
      <EmptyState
        as="h1"
        title="This link does not work"
        description="The owner may have turned it off, or part of the address is missing. Ask them for a new link."
        action={<LinkButton href="/">Go to the home page</LinkButton>}
      />
    </main>
  );
}
