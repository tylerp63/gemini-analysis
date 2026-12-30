import { Check } from "lucide-react";
import type { Metadata } from "next";
import type { ReactNode } from "react";
import { LinkButton } from "@/components/ui";
import { extraMatch, formatPrice, limits, type Plan, plans } from "@/config/plans";
import { BillingButton } from "@/lib/billing/redirect-button";
import { MIN_PLAYS } from "@/lib/volleyball";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Start with one free analysis. Pay monthly for regular matches, or buy one match at a time.",
  alternates: { canonical: "/pricing" },
};

const questions: { question: string; answer: string }[] = [
  {
    question: "What does one match credit cover?",
    answer:
      "One analysis of up to 150 minutes from one video. Corrections, share links, highlight clips and watching the report again are included.",
  },
  {
    question: "How much video does the advice need?",
    answer: `At least ${MIN_PLAYS} plays by you. A full set is often enough and a whole match is better. Ten minutes may not be, but you still get the full report for that part.`,
  },
  {
    question: "What if an analysis fails?",
    answer: "The credit goes back to your account automatically. The same is true for the free analysis.",
  },
  {
    question: "Do credits roll over?",
    answer:
      "Monthly credits last until the end of the billing period. Extra matches you buy do not expire. Monthly credits are used first.",
  },
  {
    question: "Can I change or cancel my plan?",
    answer: `Yes, in settings at any time. An upgrade starts right away. You pay for the rest of the current period and get the extra credits for that part of it, rounded to the nearest whole credit. Upgrade at the start and you get all ${plans.plus.creditsPerPeriod - plans.player.creditsPerPeriod} extra. Upgrade in the last few days and you get none until the plan renews. A downgrade or cancellation takes effect at the end of the billing period.`,
  },
  {
    question: "How long do you keep my video?",
    answer: `Uploaded video is deleted ${limits.retention.videoDays} days after the analysis. Your reports stay until you delete them.`,
  },
];

export default function PricingPage() {
  return (
    <main id="main" className="page py-12 sm:py-16">
      <header className="grid max-w-2xl gap-3">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
          Know what to work on after every match
        </h1>
        <p className="text-muted">
          Every plan shows one player what cost points, what worked and what to practice next, with the plays to prove
          it. Try ten minutes of your own match for free. Pay when you want the whole match.
        </p>
      </header>

      <div className="mt-10 grid border-y border-line bg-surface md:grid-cols-3 md:border-x">
        <PlanColumn plan={plans.free}>
          <LinkButton href="/signup" variant="secondary" className="w-full">
            Start free
          </LinkButton>
        </PlanColumn>
        <PlanColumn plan={plans.player}>
          <BillingButton action="player" signUpReturn="/pricing">
            Choose {plans.player.name}
          </BillingButton>
        </PlanColumn>
        <PlanColumn plan={plans.plus}>
          <BillingButton action="plus" signUpReturn="/pricing">
            Choose {plans.plus.name}
          </BillingButton>
        </PlanColumn>
      </div>

      <section
        aria-labelledby="extra-title"
        className="mt-8 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="grid gap-1">
          <h2 id="extra-title" className="font-semibold">
            {extraMatch.name}, <span className="tnum">{formatPrice(extraMatch.priceUsd)}</span>
          </h2>
          <p className="text-sm text-muted">{extraMatch.summary}</p>
        </div>
        <BillingButton action="extra" signUpReturn="/pricing" variant="secondary" className="sm:w-56">
          Buy one match
        </BillingButton>
      </section>
      <p className="mt-4 text-sm text-muted">Prices are in US dollars. Plans renew monthly until canceled.</p>

      <section aria-labelledby="questions-title" className="mt-16 max-w-2xl">
        <h2 id="questions-title" className="text-xl font-semibold">
          Questions
        </h2>
        <dl className="mt-4">
          {questions.map(({ question, answer }) => (
            <div key={question} className="grid gap-1 border-t border-line py-4">
              <dt className="font-medium">{question}</dt>
              <dd className="text-sm text-muted">{answer}</dd>
            </div>
          ))}
        </dl>
      </section>
    </main>
  );
}

function PlanColumn({ plan, children }: { plan: Plan; children: ReactNode }) {
  return (
    <section
      aria-labelledby={`plan-${plan.id}`}
      className="flex flex-col gap-5 border-line p-5 not-first:border-t sm:p-6 md:not-first:border-t-0 md:not-first:border-l"
    >
      <div className="grid gap-1">
        <h2 id={`plan-${plan.id}`} className="font-semibold">
          {plan.name}
        </h2>
        <p className="tnum text-3xl font-semibold">
          {formatPrice(plan.priceUsd)}
          {plan.priceUsd > 0 && <span className="text-base font-normal text-muted"> per month</span>}
        </p>
        <p className="mt-1 text-sm text-muted">{plan.summary}</p>
      </div>
      <ul className="grid gap-2 text-sm">
        {plan.features.map((feature) => (
          <li key={feature} className="flex gap-2">
            <Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-accent" />
            {feature}
          </li>
        ))}
      </ul>
      <div className="mt-auto pt-2">{children}</div>
    </section>
  );
}
