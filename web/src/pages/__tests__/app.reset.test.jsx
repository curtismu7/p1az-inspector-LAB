import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App, { modeLines } from "../../App.jsx";
import shipped from "../../../../server/diagrams/p1az-inspector-flow.json";

let requests;
let resetOk;
let liveConfigured;
let serverMode;
function fakeServer() {
  requests = [];
  globalThis.fetch = vi.fn(async (url, init = {}) => {
    const method = init.method || "GET";
    requests.push(`${method} ${url}`);
    const ok = (data) => ({ ok: true, status: 200, json: async () => data });
    if (url === "/api/reset") return resetOk ? ok({ ok: true, cleared: ["calls"], kept: ["settings"] }) : { ok: false, status: 502, json: async () => ({}) };
    if (url === "/api/settings") return ok({ environmentId: "", region: "com", clientId: "", endpointId: "", clientSecret: "", configured: liveConfigured });
    if (url === "/api/calls") return ok({ calls: [] });
    if (url === "/api/endpoints") return ok({ endpoints: [] });
    if (url === "/api/diagrams/p1az-inspector-flow") return ok(shipped);
    if (url === "/api/config") return ok({ modes: ["mock", "live"], liveConfigured, rules: {} });
    if (url === "/api/info") return ok({ source: serverMode, realAvailable: liveConfigured, realReason: liveConfigured ? null : "incomplete" });
    if (url === "/api/mode" && method === "POST") {
      const body = JSON.parse(init.body || "{}");
      if (body.source === "real" && !liveConfigured) return { ok: false, status: 409, json: async () => ({ error: "real_not_available", message: "incomplete" }) };
      serverMode = body.source;
      return ok({ source: serverMode, realAvailable: liveConfigured, realReason: null });
    }
    return ok({});
  });
}
beforeEach(() => { localStorage.clear(); window.location.hash = ""; resetOk = true; liveConfigured = false; serverMode = "mock"; fakeServer(); });

describe("Reset (rule 3)", () => {
  it("is in the header and asks the server to reset, then says what it did and what it kept", async () => {
    render(<App />);
    await userEvent.click(screen.getByTestId("reset"));
    expect(requests).toContain("POST /api/reset");
    expect(await screen.findByText(/call log cleared, diagram restored\. Saved settings kept\./)).toBeInTheDocument();
  });

  it("says so when the server cannot be reached, instead of pretending it worked", async () => {
    resetOk = false;
    render(<App />);
    await userEvent.click(screen.getByTestId("reset"));
    expect(await screen.findByText(/Reset failed: could not reach the server\./)).toBeInTheDocument();
  });

  it("remounts the page, so the diagram boxes (held in page state) start over", async () => {
    render(<App />);
    await userEvent.click(screen.getByRole("link", { name: "How it fits" }));
    const before = screen.getByRole("main").lastElementChild; // the page view
    await userEvent.click(screen.getByTestId("reset"));
    await screen.findByText(/diagram restored/);
    expect(screen.getByRole("main").lastElementChild).not.toBe(before);
  });
});

const modal = () => screen.queryByTestId("mode-modal");
const closeModal = async () => { await userEvent.click(await screen.findByTestId("mode-modal-ok")); };

describe("Mock / Live toggle and the Real-or-mock modal (rules 1 and 2, owner 2026-10-31 and 2026-11-28)", () => {
  it("opens in Mock; the header shows the mode and the modal says MOCK with the lab's own line", async () => {
    render(<App />);
    expect(screen.getByTestId("mode-select")).toHaveValue("mock");
    expect(screen.getByTestId("mode")).toHaveTextContent("Mode: mock");
    expect(await screen.findByTestId("mode-modal")).toHaveAttribute("data-mode", "mock");
    expect(modal()).toHaveTextContent(/MOCK/);
    expect(modal()).toHaveTextContent(/built-in Mock engine answers inside this app\. It is not PingOne Authorize, and nothing leaves this machine\./);
    expect(modal()).toHaveTextContent(/UNVERIFIED against PingOne's documentation/);
  });

  it("no modal until /api/info answers (a Live server never flashes MOCK), and none if it never does", async () => {
    liveConfigured = true;
    serverMode = "real";
    let release;
    const held = new Promise((r) => { release = r; });
    const inner = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url, init) => (url === "/api/info" ? held.then(() => inner(url, init)) : inner(url, init)));
    const { unmount } = render(<App />);
    await waitFor(() => expect(requests).toContain("GET /api/config"));
    expect(modal()).toBeNull();
    release();
    await waitFor(() => expect(modal()).toHaveAttribute("data-mode", "real"));
    unmount();
    sessionStorage.clear();
    globalThis.fetch = vi.fn(async (url, init) => (url === "/api/info" ? { ok: false, status: 500, json: async () => ({}) } : inner(url, init)));
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("mode")).toBeInTheDocument());
    await new Promise((r) => setTimeout(r, 50));
    expect(modal()).toBeNull();
  });

  it("the old simulation banner is gone", async () => {
    render(<App />);
    expect(screen.queryByTestId("banner")).toBeNull();
    expect(document.querySelector("main .banner")).toBeNull();
  });

  it("Got it closes it, and a re-render in the same session does not show it again", async () => {
    const { unmount } = render(<App />);
    await closeModal();
    expect(modal()).toBeNull();
    unmount();
    render(<App />);
    await waitFor(() => expect(requests.filter((r) => r === "GET /api/info").length).toBeGreaterThan(1));
    await new Promise((r) => setTimeout(r, 50));
    expect(modal()).toBeNull();
  });

  it("Live, not set up: the toggle refuses (409) and the mode stays mock", async () => {
    render(<App />);
    await closeModal();
    await userEvent.selectOptions(screen.getByTestId("mode-select"), "real"); // the switch asks the server, which refuses
    expect(screen.getByTestId("mode")).toHaveTextContent("Mode: mock");
    expect(modal()).toBeNull();
    expect(requests.some((r) => r.startsWith("POST /api/mode"))).toBe(false);
  });

  it("Live, set up: switching goes through the server, the modal follows with REAL, and pages reload", async () => {
    liveConfigured = true;
    render(<App />);
    await closeModal();
    await userEvent.selectOptions(screen.getByTestId("mode-select"), "real");
    await waitFor(() => expect(modal()).toHaveAttribute("data-mode", "real"));
    expect(modal()).toHaveTextContent(/REAL/);
    expect(modal()).toHaveTextContent(/Owner-run\./);
    expect(screen.getByTestId("mode")).toHaveTextContent("Mode: live");
    // Cloud Live reaches two PingOne hosts in turn (token, then API), so the line must not claim "the one" host.
    expect(modal()).toHaveTextContent(/only to the PingOne hosts for your region, or to the PingAuthorize URL or loopback base URL you saved on Settings/);
    expect(modal()).toHaveTextContent(/A Mock Authorize you point it at is still a simulation/);
    expect(modal()).not.toHaveTextContent(/The answers are real\./);
    expect(modal()).not.toHaveTextContent(/the one PingOne environment/);
    expect(modal()).toHaveTextContent(/UNVERIFIED against PingOne's documentation/);
    await closeModal();
    expect(modal()).toBeNull();
  });

  it("a Live server that is already set up on load shows REAL after /api/info answers (no modal first, then REAL)", async () => {
    liveConfigured = true;
    serverMode = "real";
    render(<App />);
    await waitFor(() => expect(modal()).toHaveAttribute("data-mode", "real"));
    expect(screen.getByTestId("mode")).toHaveTextContent("Mode: live");
  });

  it("the toggle and the mode are on every page (Console, Settings, How it fits), also in presenter mode, with no banner", async () => {
    render(<App />);
    await closeModal();
    for (const name of ["Console", "Settings", "How it fits"]) {
      await userEvent.click(screen.getByRole("link", { name }));
      expect(screen.getByTestId("mode-select")).toBeInTheDocument();
      expect(screen.getByTestId("mode")).toHaveTextContent("Mode: mock");
      expect(screen.queryByTestId("banner")).toBeNull();
    }
    await userEvent.keyboard("p");
    expect(screen.getByTestId("presenter")).toHaveTextContent("Exit present (Esc)");
    expect(screen.getByTestId("mode-select")).toBeInTheDocument();
    expect(screen.getByTestId("mode")).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByTestId("presenter")).toHaveTextContent("Presenter (P)");
  });

  it("the lines never claim a mode they are not in, and each state the old banner had still reaches the viewer", () => {
    expect(modeLines(true).mock).toMatch(/Mock engine/);
    expect(modeLines(true).real).toMatch(/^Owner-run\./);
    expect(modeLines(false).real).toMatch(/^Live is not set up\. Nothing is sent: open Settings/);
    expect(modeLines(null).real).toMatch(/^Checking whether Live is set up\. Nothing is sent until it is\./);
    for (const t of [modeLines(true).mock, modeLines(true).real, modeLines(false).real]) expect(/hosted/i.test(t)).toBe(false);
    expect(modeLines(true).real).not.toMatch(/Mock engine/);
  });
});

describe("shell bar (UI patterns sections 1 and 2)", () => {
  it("brand, mode badge, the current page pill and the TopMenu sit in header.shell-bar; then main", async () => {
    render(<App />);
    const bar = document.querySelector("header.shell-bar");
    expect(bar).not.toBeNull();
    expect(bar.querySelector(".shell-brand h1")).toHaveTextContent("P1AZ Inspector LAB");
    expect(bar.querySelector(".shell-brand [data-testid=mode]")).toHaveTextContent("Mode: mock");
    expect(bar.querySelector('.shell-nav a[aria-current="page"]')).toHaveTextContent("Console");
    expect(bar.querySelector("[data-testid=top-menu]")).toHaveClass("shell-right");
    expect(bar.nextElementSibling).toBe(screen.getByRole("main"));
    await userEvent.click(screen.getByRole("link", { name: "Settings" }));
    expect(bar.querySelector('.shell-nav a[aria-current="page"]')).toHaveTextContent("Settings");
    expect(bar.querySelectorAll('.shell-nav a[aria-current="page"]')).toHaveLength(1);
  });
});
