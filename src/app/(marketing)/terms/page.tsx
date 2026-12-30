import type { Metadata } from "next";
import Link from "next/link";
import { limits, MAX_WINDOW_SECONDS, plans } from "@/config/plans";
import { site } from "@/config/site";
import { Bullets, LegalPage, SupportLink } from "../_components/legal";

export const metadata: Metadata = {
  title: "Terms",
  description: `The terms for using ${site.name}.`,
  alternates: { canonical: "/terms" },
};

const link = "font-medium underline underline-offset-4";

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms"
      intro={
        <p>
          These terms are the agreement between you and the operator of {site.name} (“we”). By creating
          an account you accept them.
        </p>
      }
      sections={[
        {
          id: "account",
          title: "Your account",
          body: (
            <>
              <p>
                You must be at least {site.minimumAge} years old. If you are not yet an adult where you
                live, a parent or guardian must agree to these terms with you, and must make any
                purchase.
              </p>
              <p>
                Accounts are for one person. Keep access to your email safe, because we use it to sign
                you in. Tell us if you think someone else has used your account.
              </p>
            </>
          ),
        },
        {
          id: "video",
          title: "Your videos",
          body: (
            <>
              <p>
                You keep all rights to what you upload. You allow us to store, convert and analyze it,
                and to show it to you and to people you share it with. That is only to provide the
                service, and it ends when the video is deleted.
              </p>
              <p>
                For every match you confirm that you have the right to use the video. That includes the
                permission of whoever filmed it, and any consent needed from the people in it, or from
                the parents of players who are minors. Follow the{" "}
                <Link href="/acceptable-use" className={link}>
                  acceptable use rules
                </Link>
                .
              </p>
              <p>
                YouTube videos are played by YouTube and stay subject to the{" "}
                <a href="https://www.youtube.com/t/terms" className={link}>
                  YouTube Terms of Service
                </a>
                .
              </p>
            </>
          ),
        },
        {
          id: "estimates",
          title: "Statistics are estimates",
          body: (
            <p>
              Contacts, scores, statistics and notes are produced by an AI model and will contain
              mistakes. Check them against the video before you rely on them. Do not use them as an
              official match record, or as the only basis for a decision about a player.
            </p>
          ),
        },
        {
          id: "payment",
          title: "Plans, credits and refunds",
          body: (
            <>
              <Bullets>
                <li>
                  One match credit pays for one analysis of up to {MAX_WINDOW_SECONDS / 60} minutes of
                  one video.
                </li>
                <li>
                  {plans.player.name} and {plans.plus.name} renew every month until you cancel. Monthly
                  credits expire at the end of the billing period.
                </li>
                <li>Matches bought one at a time do not expire while your account exists.</li>
                <li>If an analysis fails, its credit is returned automatically.</li>
                <li>
                  You can cancel in settings at any time. The plan then ends with the current billing
                  period.
                </li>
              </Bullets>
              <p>
                Payments are handled by Stripe. If something went wrong with a purchase, write to{" "}
                <SupportLink />. Nothing here limits refund or withdrawal rights that the law gives you.
              </p>
            </>
          ),
        },
        {
          id: "availability",
          title: "Changes and availability",
          body: (
            <p>
              We may change or stop parts of the service. Uploaded video is deleted{" "}
              {limits.retention.videoDays} days after the analysis, so keep your own copy. If we change
              these terms in a way that matters, we tell you before it applies.
            </p>
          ),
        },
        {
          id: "ending",
          title: "Ending the agreement",
          body: (
            <p>
              You can delete your account in settings at any time. That cancels a running plan and
              deletes your matches and videos. Unused credits are lost. We may suspend an account that
              breaks these terms, and will say why unless the law prevents it.
            </p>
          ),
        },
        {
          id: "liability",
          title: "Liability",
          body: (
            <p>
              The service is provided as it is. As far as the law allows, we are not liable for indirect
              losses, or for more than you paid us in the twelve months before the claim. This does not
              limit liability that cannot be limited by law.
            </p>
          ),
        },
        {
          id: "contact",
          title: "Contact",
          body: (
            <p>
              Write to <SupportLink />.
            </p>
          ),
        },
      ]}
    />
  );
}
