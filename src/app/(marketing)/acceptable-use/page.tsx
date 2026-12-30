import type { Metadata } from "next";
import { site } from "@/config/site";
import { Bullets, LegalPage, SupportLink } from "../_components/legal";

export const metadata: Metadata = {
  title: "Acceptable use",
  description: `What may and may not be uploaded to ${site.name}.`,
  alternates: { canonical: "/acceptable-use" },
};

export default function AcceptableUsePage() {
  return (
    <LegalPage
      title="Acceptable use"
      intro={<p>{site.name} is for studying volleyball matches. These rules keep it to that.</p>}
      sections={[
        {
          id: "upload",
          title: "What you may add",
          body: (
            <Bullets>
              <li>Volleyball matches and scrimmages that you filmed.</li>
              <li>Video that someone else filmed, if they allowed you to use it this way.</li>
              <li>Public YouTube videos that you have the right to have analyzed.</li>
            </Bullets>
          ),
        },
        {
          id: "never",
          title: "What you may not add",
          body: (
            <Bullets>
              <li>Broadcasts, streams or paid film that you have no permission to use.</li>
              <li>Video from an event or a gym where filming was not allowed.</li>
              <li>Locker rooms, changing areas, or anything filmed in secret.</li>
              <li>Anything sexual, violent or meant to humiliate someone.</li>
            </Bullets>
          ),
        },
        {
          id: "people",
          title: "Respect the people in the video",
          body: (
            <Bullets>
              <li>
                Get the consent that is needed where you live. For minors that usually means a parent or
                guardian, and often the club or school.
              </li>
              <li>Do not use reports or clips to harass, shame or track another player.</li>
              <li>Think before you share a link that includes the video. Turn it off when it has done its job.</li>
              <li>Do not use the statistics for betting.</li>
            </Bullets>
          ),
        },
        {
          id: "service",
          title: "Respect the service",
          body: (
            <Bullets>
              <li>Do not try to reach other people’s matches or get around limits and payment.</li>
              <li>Do not resell access, share an account, or use bots to create accounts or matches.</li>
              <li>Do not upload files meant to break or probe the system.</li>
            </Bullets>
          ),
        },
        {
          id: "report",
          title: "Report a problem",
          body: (
            <p>
              If a shared page shows you, your child or your work without permission, send the link to{" "}
              <SupportLink />. We can turn off the link, delete the video, and close accounts that break
              these rules.
            </p>
          ),
        },
      ]}
    />
  );
}
