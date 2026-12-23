// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ADMIN_EMAIL } from "@/lib/firebase/client";
import { FirebaseAuthContext, type AuthContextValue } from "@/lib/firebase/auth-context";

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    children,
    to,
    ...props
  }: {
    children: ReactNode;
    to: string;
    [key: string]: unknown;
  }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/news/ReaderAccountMenu", () => ({
  ReaderAccountMenu: () => <button type="button">Account</button>,
}));

import { AdminNewsroomLink } from "@/components/site/AdminNewsroomLink";
import { SiteHeader } from "@/components/site/SiteHeader";
import { NewsMasthead } from "@/components/news/NewsMasthead";

afterEach(cleanup);

function makeAuth(email: string | null, verified = true): AuthContextValue {
  const isAdmin =
    Boolean(email && verified) && email!.trim().toLowerCase() === ADMIN_EMAIL.toLowerCase();
  return {
    user: email
      ? ({ uid: "u-1", email, emailVerified: verified } as AuthContextValue["user"])
      : null,
    authReady: true,
    isAdmin,
    signInWithGoogle: vi.fn(async () => null),
    signOutUser: vi.fn(async () => undefined),
  };
}

function renderWithAuth(ui: ReactNode, email: string | null, verified = true) {
  return render(
    <FirebaseAuthContext.Provider value={makeAuth(email, verified)}>
      {ui}
    </FirebaseAuthContext.Provider>,
  );
}

describe("Admin-only Newsroom button visibility", () => {
  it("uses mwenendo360@gmail.com as ADMIN_EMAIL", () => {
    expect(ADMIN_EMAIL).toBe("mwenendo360@gmail.com");
  });

  it("hides Newsroom button from signed-out visitors across masthead and site header", () => {
    renderWithAuth(
      <>
        <AdminNewsroomLink />
        <NewsMasthead />
        <SiteHeader />
      </>,
      null,
    );
    expect(screen.queryByRole("link", { name: /newsroom/i })).toBeNull();
  });

  it("hides Newsroom button from non-admin users", () => {
    renderWithAuth(
      <>
        <AdminNewsroomLink />
        <NewsMasthead />
        <SiteHeader />
      </>,
      "reader@example.com",
    );
    expect(screen.queryByRole("link", { name: /newsroom/i })).toBeNull();
  });

  it("shows Newsroom button linking to /newsroom when signed in as mwenendo360@gmail.com", () => {
    renderWithAuth(
      <>
        <NewsMasthead />
        <SiteHeader />
      </>,
      "mwenendo360@gmail.com",
    );
    const links = screen.getAllByRole("link", { name: /newsroom/i });
    expect(links.length).toBeGreaterThanOrEqual(2);
    for (const link of links) {
      expect(link.getAttribute("href")).toBe("/newsroom");
    }
  });
});
