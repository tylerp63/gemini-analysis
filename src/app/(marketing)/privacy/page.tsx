import type { Metadata } from "next";
import { limits } from "@/config/plans";
import { site } from "@/config/site";
import { Bullets, LegalPage, SupportLink } from "../_components/legal";

export const metadata: Metadata = {
  title: "Privacy",
  description: `What ${site.name} stores, why, and for how long.`,
  alternates: { canonical: "/privacy" },
};

const services: { name: string; does: string }[] = [
  { name: "Supabase", does: "Sign-in and the database with your account and reports" },
  { name: "Vercel", does: "Runs the website" },
  { name: "Cloudflare", does: "Stores uploaded video and highlight clips" },
  { name: "Modal", does: "Runs the video processing" },
  { name: "Google", does: "Gemini analyzes the video. Also YouTube playback, and sign-in if you use it" },
  { name: "Stripe", does: "Payments" },
  { name: "Resend", does: "Sends email" },
];

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy"
      intro={
        <p>
          We store what is needed to analyze your matches and nothing for advertising. There are no ad
          trackers and no analytics scripts on this site.
        </p>
      }
      sections={[
        {
          id: "what",
          title: "What we store",
          body: (
            <Bullets>
              <li>
                <strong className="font-semibold">Account.</strong> Your email address, your name if you
                add it or Google sends it, and when you confirmed your age and accepted the terms.
              </li>
              <li>
                <strong className="font-semibold">Matches.</strong> The YouTube link or the video file,
                the teams, jersey numbers and dates you enter, and the report made from them.
              </li>
              <li>
                <strong className="font-semibold">Payments.</strong> Your plan, your credits and a Stripe
                customer number. Card details go to Stripe and never reach us.
              </li>
              <li>
                <strong className="font-semibold">Technical records.</strong> Error codes and internal
                ids. We keep emails, links and video content out of our logs. The services below keep
                their own access logs, which include IP addresses.
              </li>
            </Bullets>
          ),
        },
        {
          id: "age",
          title: "Age",
          body: (
            <>
              <p>
                We ask for your date of birth when you sign up, check it, and do not save it. We only
                record that you are {site.minimumAge} or older. If you are younger, no account is kept.
                If you came through Google, the sign-in it created is deleted at once.
              </p>
              <p>
                If you believe a child under {site.minimumAge} has an account, write to <SupportLink />{" "}
                and we will delete it.
              </p>
            </>
          ),
        },
        {
          id: "others",
          title: "Other people in your videos",
          body: (
            <p>
              A match video shows other players, some of whom may be minors. We analyze movement and
              jersey numbers to count volleyball contacts. We do not use face recognition and do not try
              to find out who anyone is. If you appear in a video here and want it removed, write to{" "}
              <SupportLink />.
            </p>
          ),
        },
        {
          id: "services",
          title: "Services we use",
          body: (
            <>
              <p>These companies process data for us, each only for its part:</p>
              <dl className="border-t border-line">
                {services.map(({ name, does }) => (
                  <div
                    key={name}
                    className="grid gap-x-6 border-b border-line py-3 sm:grid-cols-[8rem_1fr]"
                  >
                    <dt className="font-medium">{name}</dt>
                    <dd className="text-muted">{does}</dd>
                  </div>
                ))}
              </dl>
              <p>
                Some of them work in the United States and other countries. We do not sell your data.
              </p>
            </>
          ),
        },
        {
          id: "time",
          title: "How long we keep it",
          body: (
            <Bullets>
              <li>Uploaded video: {limits.retention.videoDays} days after the analysis.</li>
              <li>
                Uploads that were never finished, or whose analysis failed: about {limits.retention.abandonedUploadHours} hours.
              </li>
              <li>Reports and account: until you delete them.</li>
              <li>
                A deleted account: its random internal number stays for about two days, so late files can
                be removed too.
              </li>
              <li>Payment records: Stripe keeps these as long as the law requires.</li>
            </Bullets>
          ),
        },
        {
          id: "sharing",
          title: "Share links",
          body: (
            <p>
              Matches are private. If you create a share link, anyone who has it can see that report. An
              uploaded video is included only if you turn that on. The page does not show your name or
              email. You can turn a link off at any time.
            </p>
          ),
        },
        {
          id: "cookies",
          title: "Cookies and browser storage",
          body: (
            <p>
              We use cookies to keep you signed in, and one for up to fifteen minutes during sign-up. Your
              browser also keeps the progress of an unfinished upload and what you typed in the new match
              form. YouTube may set its own cookies when you play a YouTube video.
            </p>
          ),
        },
        {
          id: "rights",
          title: "Your choices",
          body: (
            <p>
              You can correct a report, export it, delete a match, or delete your account with everything
              in it, all from the site. To ask for a copy of your data, or if you have a question or a
              complaint, write to <SupportLink />. Depending on where you live, you may also have the
              right to complain to a data protection authority.
            </p>
          ),
        },
      ]}
    />
  );
}
