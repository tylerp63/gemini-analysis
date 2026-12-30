import "server-only";

import { Resend } from "resend";
import { site } from "@/config/site";
import { emailEnv } from "@/lib/env";
import { appUrl } from "@/lib/env.public";
import { logError } from "@/lib/http";
import { createAdminClient } from "@/lib/supabase/admin";

const ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => ESCAPES[char]!);

/** The title comes from a person or the AI, so it is escaped and kept on one line. */
export function reportReadyEmail(matchId: string, title: string | null) {
  const name = title?.replace(/\s+/g, " ").trim() || "your match";
  const link = `${appUrl()}/matches/${matchId}`;
  const settings = `${appUrl()}/settings`;
  return {
    subject: "Your match report is ready",
    text: [
      `The report for ${name} is ready.`,
      link,
      "The stats are AI estimates. You can check each one against the video and correct it.",
      `Turn these emails off: ${settings}`,
      site.name,
    ].join("\n\n"),
    html: [
      `<p>The report for ${escapeHtml(name)} is ready.</p>`,
      `<p><a href="${escapeHtml(link)}">Open the report</a></p>`,
      "<p>The stats are AI estimates. You can check each one against the video and correct it.</p>",
      `<p><a href="${escapeHtml(settings)}">Turn these emails off</a></p>`,
      `<p>${escapeHtml(site.name)}</p>`,
    ].join("\n"),
  };
}

/**
 * Tells the owner that a report is ready. Does nothing without an email key or when the owner turned emails
 * off. Never throws: email must not affect a report. Returns whether an email was sent.
 */
export async function sendReportReady(options: {
  userId: string;
  matchId: string;
  title: string | null;
  jobId: string;
}): Promise<boolean> {
  try {
    const env = emailEnv();
    if (!env) return false;
    const db = createAdminClient();
    const profile = await db
      .from("profiles")
      .select("email_reports")
      .eq("id", options.userId)
      .maybeSingle();
    if (profile.error) throw profile.error;
    if (!profile.data?.email_reports) return false;

    const { data, error } = await db.auth.admin.getUserById(options.userId);
    if (error) throw error;
    if (!data.user.email) return false;

    const result = await new Resend(env.apiKey).emails.send(
      { from: env.from, to: data.user.email, ...reportReadyEmail(options.matchId, options.title) },
      { idempotencyKey: `report-ready/${options.jobId}` },
    );
    if (result.error) throw result.error;
    return true;
  } catch (error) {
    logError("email.report_ready", error, { match_id: options.matchId });
    return false;
  }
}
