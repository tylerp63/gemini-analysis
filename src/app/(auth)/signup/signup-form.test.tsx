import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import type * as SignIn from "../_lib/sign-in";

const mocks = vi.hoisted(() => ({
  submitBirthDate: vi.fn(),
  acceptTerms: vi.fn(),
  sendEmailCode: vi.fn(),
  goToGoogle: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }) }));
vi.mock("../_lib/actions", () => ({
  submitBirthDate: mocks.submitBirthDate,
  acceptTerms: mocks.acceptTerms,
}));
vi.mock("../_lib/sign-in", async (original) => ({
  ...(await original<typeof SignIn>()),
  sendEmailCode: mocks.sendEmailCode,
  goToGoogle: mocks.goToGoogle,
}));

import { SignupForm } from "./signup-form";

const metadata = { age_confirmed: true, terms_version: "v" };

async function enterBirthDate() {
  const user = userEvent.setup();
  render(<SignupForm next="/matches" google />);
  await user.selectOptions(screen.getByLabelText("Month"), "2");
  await user.type(screen.getByLabelText("Day"), "20");
  await user.type(screen.getByLabelText("Year"), "2000");
  await user.click(screen.getByRole("button", { name: "Continue" }));
  return user;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.submitBirthDate.mockResolvedValue({ status: "ok" });
  mocks.acceptTerms.mockResolvedValue({ status: "ok", metadata });
  mocks.sendEmailCode.mockResolvedValue(null);
  mocks.goToGoogle.mockResolvedValue(null);
});

it("asks for the date of birth before it offers any way to sign up", () => {
  render(<SignupForm next="/matches" google />);
  expect(screen.getByLabelText("Year")).toBeInTheDocument();
  expect(screen.queryByLabelText("Email")).toBeNull();
  expect(screen.queryByRole("button", { name: /Google/ })).toBeNull();
});

it("offers no way to sign up to someone under 13", async () => {
  mocks.submitBirthDate.mockResolvedValue({ status: "under_age" });
  await enterBirthDate();
  expect(await screen.findByRole("heading", { name: /cannot create/ })).toBeInTheDocument();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
});

it("holds email and Google back until the terms are accepted", async () => {
  const user = await enterBirthDate();
  await user.click(await screen.findByRole("button", { name: /Google/ }));
  await user.type(screen.getByLabelText("Email"), "a@example.test");
  await user.click(screen.getByRole("button", { name: "Email me a code" }));
  expect(screen.getByText("Accept the terms to continue.")).toBeInTheDocument();
  expect(mocks.goToGoogle).not.toHaveBeenCalled();
  expect(mocks.sendEmailCode).not.toHaveBeenCalled();

  await user.click(screen.getByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: "Email me a code" }));
  expect(await screen.findByLabelText("Code")).toBeInTheDocument();
  expect(mocks.acceptTerms).toHaveBeenCalledWith({ month: 2, day: 20, year: 2000 });
  expect(mocks.sendEmailCode).toHaveBeenCalledWith("a@example.test", "/matches", metadata);
});

it("records consent before it leaves for Google", async () => {
  const user = await enterBirthDate();
  await user.click(await screen.findByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: /Google/ }));
  await vi.waitFor(() => expect(mocks.goToGoogle).toHaveBeenCalledWith("/matches"));
  expect(mocks.acceptTerms.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.goToGoogle.mock.invocationCallOrder[0]!,
  );
});

it("says so when the server cannot save the consent", async () => {
  mocks.acceptTerms.mockResolvedValue({ status: "error" });
  const user = await enterBirthDate();
  await user.click(await screen.findByRole("checkbox"));
  await user.click(screen.getByRole("button", { name: /Google/ }));
  expect(await screen.findByRole("alert")).toHaveTextContent("We could not save that");
  expect(mocks.goToGoogle).not.toHaveBeenCalled();
});
