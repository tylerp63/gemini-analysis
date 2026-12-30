import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ send: vi.fn(), profile: vi.fn(), user: vi.fn() }));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.send };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.profile }) }) }),
    auth: { admin: { getUserById: mocks.user } },
  }),
}));

import { reportReadyEmail, sendReportReady } from ".";

const options = { userId: "u", matchId: "m", title: "Final", jobId: "j" };

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubEnv("RESEND_API_KEY", "test-key");
  vi.stubEnv("EMAIL_FROM", "reports@example.test");
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");
  mocks.profile.mockResolvedValue({ data: { email_reports: true }, error: null });
  mocks.user.mockResolvedValue({ data: { user: { email: "p@example.test" } }, error: null });
  mocks.send.mockResolvedValue({ data: { id: "1" }, error: null });
});

describe("sendReportReady", () => {
  it("sends once per job", async () => {
    expect(await sendReportReady(options)).toBe(true);
    const [message, request] = mocks.send.mock.calls[0]!;
    expect(message).toMatchObject({ to: "p@example.test", from: "reports@example.test" });
    expect(message.text).toContain("https://app.test/matches/m");
    expect(request).toEqual({ idempotencyKey: "report-ready/j" });
  });

  it("does nothing, silently, without a key", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    expect(await sendReportReady(options)).toBe(false);
    expect(mocks.profile).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("respects the owner's setting", async () => {
    mocks.profile.mockResolvedValue({ data: { email_reports: false }, error: null });
    expect(await sendReportReady(options)).toBe(false);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("never throws, and keeps the address out of the log", async () => {
    mocks.send.mockRejectedValue(new Error("p@example.test bounced"));
    expect(await sendReportReady(options)).toBe(false);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("example.test");
  });
});

describe("reportReadyEmail", () => {
  it("escapes the title", () => {
    const { html } = reportReadyEmail("m", '<img src=x onerror="1">\r\nBcc: a');
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img src=x onerror=&quot;1&quot;&gt; Bcc: a");
  });
});
