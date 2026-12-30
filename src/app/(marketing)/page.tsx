import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { TeamSwatch } from "@/components/film/contact-label";
import { LinkButton, Table, TBody, Td, Th, THead, Tr } from "@/components/ui";
import {
  extraMatch,
  formatPrice,
  limits,
  MAX_WINDOW_SECONDS,
  PAID_PLAN_IDS,
  plans,
  TRIAL_WINDOW_SECONDS,
} from "@/config/plans";
import {
  computeMatchStats,
  formatHittingPct,
  formatRating,
  sampleEvents,
  sampleMatch,
} from "@/lib/volleyball";
import { AdvicePreview } from "./_components/advice-preview";
import { CorrectionDemo } from "./_components/correction-demo";
import { SampleDemo } from "./_components/sample-demo";

export const metadata: Metadata = { alternates: { canonical: "/" } };

const trialMinutes = TRIAL_WINDOW_SECONDS / 60;
const matchMinutes = MAX_WINDOW_SECONDS / 60;

export default function HomePage() {
  return (
    <main id="main">
      <section className="page pt-8 pb-14 sm:pt-16 sm:pb-20">
        <h1 className="max-w-[13ch] text-[2.75rem] leading-[0.98] font-semibold tracking-[-0.04em] sm:text-7xl lg:text-[5.75rem]">
          Know what to work on after every match.
        </h1>
        <div className="mt-6 grid gap-6 sm:mt-8 lg:grid-cols-[minmax(0,34rem)_auto] lg:items-end lg:justify-between">
          <p className="text-lg text-pretty text-muted">
            Add the video of your volleyball match and your jersey number. You see what cost you points, what
            worked and what to practice next, and you can watch every play behind it.
          </p>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <LinkButton href="/signup" size="lg">
              Analyze {trialMinutes} minutes free
            </LinkButton>
            <Link href="/sample" className="py-3 font-medium underline underline-offset-4">
              Open the sample match
            </Link>
          </div>
        </div>
        <div className="mt-10 sm:mt-14">
          <AdvicePreview />
        </div>
      </section>

      <section className="border-t border-line">
        <div className="page grid gap-8 py-14 sm:py-20">
          <Lead title="Every touch behind it">
            <p>
              The report lists each contact, rally by rally, next to the video. That is where the advice comes from,
              and where you check it.
            </p>
          </Lead>
          <SampleDemo />
        </div>
      </section>

      <Band>
        <Lead title="Your line, and everyone else’s">
          <p>
            Tell us your jersey number and your own stats come first. The report covers both teams, so
            you can also see who passed well against you and where they hit.
          </p>
          <p>Hitting percentage, pass rating and the rest follow the usual box score rules.</p>
        </Lead>
        <SampleBoxScore />
      </Band>

      <Band>
        <Lead title="It will get some wrong. You can fix them.">
          <p>
            An AI model watches the video. It can miss a touch or misread a number, more often when the
            camera is far away. Contacts it was unsure about are marked for you to check.
          </p>
          <p>Correct one contact and every total is counted again. Try it on this serve.</p>
        </Lead>
        <CorrectionDemo />
      </Band>

      <Band>
        <Lead title="What to film">
          <p>A phone on a tripod is enough if the picture shows the whole court.</p>
        </Lead>
        <dl className="border-t-2 border-ink">
          <Row term="Camera">In one place, raised, ideally behind the end line.</Row>
          <Row term="Jerseys">Numbers you can read yourself when you pause the video.</Row>
          <Row term="Length">
            Up to {matchMinutes} minutes for one match. You choose where it starts and ends.
          </Row>
          <Row term="Source">
            A public YouTube link, or a file of up to {limits.upload.maxBytes / 1024 ** 3} GB. Highlight
            clips need the file.
          </Row>
          <Row term="Privacy">
            Matches are private until you share a link. Uploaded video is deleted after{" "}
            {limits.retention.videoDays} days. The report stays.
          </Row>
        </dl>
      </Band>

      <Band>
        <Lead title="What it costs">
          <p>
            The first {trialMinutes} minutes are free, with no card. If an analysis fails, the credit
            comes back.
          </p>
          <p>
            <Link href="/pricing" className="font-medium text-ink underline underline-offset-4">
              Compare the plans
            </Link>
          </p>
        </Lead>
        <dl className="border-t-2 border-ink">
          <Row term={extraMatch.name} value={formatPrice(extraMatch.priceUsd)}>
            One match, no subscription. Does not expire.
          </Row>
          {PAID_PLAN_IDS.map((id) => (
            <Row
              key={id}
              term={plans[id].name}
              value={
                <>
                  {formatPrice(plans[id].priceUsd)}
                  <span className="font-normal text-muted"> a month</span>
                </>
              }
            >
              {plans[id].creditsPerPeriod} matches every month.
            </Row>
          ))}
        </dl>
      </Band>

      <section className="border-t border-line">
        <div className="page flex flex-col items-start gap-8 py-16 sm:flex-row sm:items-end sm:justify-between sm:py-24">
          <h2 className="max-w-[16ch] text-4xl leading-none font-semibold tracking-[-0.035em] sm:text-6xl">
            Start with the set you keep replaying.
          </h2>
          <LinkButton href="/signup" size="lg">
            Analyze {trialMinutes} minutes free
          </LinkButton>
        </div>
      </section>
    </main>
  );
}

function Band({ children }: { children: ReactNode }) {
  return (
    <section className="border-t border-line">
      <div className="page grid gap-8 py-14 sm:py-20 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-16">
        {children}
      </div>
    </section>
  );
}

function Lead({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="text-3xl leading-[1.05] font-semibold tracking-[-0.03em] sm:text-4xl">
        {title}
      </h2>
      <div className="mt-4 grid max-w-[46ch] gap-3 text-pretty text-muted">{children}</div>
    </div>
  );
}

function Row({ term, value, children }: { term: string; value?: ReactNode; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 border-b border-line py-4 sm:grid-cols-[8rem_1fr_auto]">
      <dt className="font-medium">{term}</dt>
      <dd className="text-muted max-sm:col-span-2 max-sm:row-start-2">{children}</dd>
      {value && <dd className="tnum font-medium">{value}</dd>}
    </div>
  );
}

function SampleBoxScore() {
  const { players } = computeMatchStats(sampleEvents);
  const lines = [...players]
    .sort((a, b) => b.points_contributed - a.points_contributed || b.digs - a.digs)
    .slice(0, 7);
  return (
    <div className="min-w-0 border-t-2 border-ink">
      <Table label="Box score from the sample match">
        <THead>
          <Tr>
            <Th className="pl-0">Player</Th>
            <Th numeric>Kills</Th>
            <Th numeric>Hitting</Th>
            <Th numeric>Aces</Th>
            <Th numeric>Blocks</Th>
            <Th numeric>Digs</Th>
            <Th numeric className="pr-0">
              Passing
            </Th>
          </Tr>
        </THead>
        <TBody>
          {lines.map((line) => (
            <Tr key={`${line.team}${line.key}`}>
              <Th scope="row" className="py-3 pl-0">
                <span className="flex items-center gap-2">
                  <TeamSwatch team={line.team} />
                  <span className="tnum">{line.player}</span>
                  <span className="font-normal text-muted">{sampleMatch[line.team].short_code}</span>
                </span>
              </Th>
              <Td numeric>{line.kills}</Td>
              <Td numeric>{formatHittingPct(line.hitting_pct)}</Td>
              <Td numeric>{line.aces}</Td>
              <Td numeric>{line.stuff_blocks}</Td>
              <Td numeric>{line.digs}</Td>
              <Td numeric className="pr-0">
                {formatRating(line.pass_rating)}
              </Td>
            </Tr>
          ))}
        </TBody>
      </Table>
      <p className="pt-3 text-sm text-muted">
        From the sample above. A dash means the player had no attempts.
      </p>
    </div>
  );
}
