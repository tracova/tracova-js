// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DSN, fakeServer } from "../../core/test/helpers";
import { close, flush, init, ReportProblem, setUser } from "../src";

let root: Root;
let div: HTMLElement;
beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  div = document.body.appendChild(document.createElement("div"));
  root = createRoot(div);
});
afterEach(async () => {
  act(() => root.unmount());
  div.remove();
  await close(0);
  vi.unstubAllGlobals();
});

const button = (text: string) => Array.from(div.querySelectorAll("button")).find((b) => b.textContent === text)!;
const fill = (name: string, value: string) => (div.querySelector<HTMLInputElement>(`[name=${name}]`)!.value = value);
const submit = () => act(() => void div.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));

it("sends a report and thanks", async () => {
  const srv = fakeServer();
  init({ dsn: DSN, release: "1.0", tracesSampleRate: 0 });
  setUser({ id: "42", email: "ada@example.com" });
  const onSent = vi.fn();
  act(() => root.render(<ReportProblem onSent={onSent} words={{ button: "Aide" }} />));
  expect(div.querySelector("dialog")).toBeNull();
  act(() => button("Aide").click());
  // Never in a replay, and the known address is there to be seen.
  expect(div.querySelector("dialog")!.hasAttribute("data-tracova-block")).toBe(true);
  expect(div.querySelector<HTMLInputElement>("[name=contact]")!.value).toBe("ada@example.com");
  expect(div.textContent).toContain("phone number (optional)");
  fill("message", "I cannot pay");
  fill("contact", "+250 788 123 456");
  submit();
  expect(div.querySelector("[role=status]")!.textContent).toContain("Thank you");
  await flush();
  const [r] = srv.of("user_report");
  expect(r).toMatchObject({ message: "I cannot pay", phone: "+250 788 123 456", user_id: "42", route: "/" });
  expect(r.email).toBeUndefined();
  expect(onSent).toHaveBeenCalledWith(r.report_id);
  act(() => button("Close").click());
  expect(div.querySelector("dialog")).toBeNull();
});

it("keeps what was typed when it cannot be sent, and does not submit a form around it", () => {
  const outer = vi.fn();
  act(() => root.render(<div onSubmit={outer}><ReportProblem contact="none" trigger={<a href="#help">Help</a>} /></div>));
  act(() => div.querySelector("a")!.click());
  expect(div.querySelector("[name=contact]")).toBeNull();
  fill("message", "hello");
  submit(); // init was never called
  expect(div.querySelector("[role=alert]")!.textContent).toContain("could not be sent");
  expect(div.querySelector<HTMLTextAreaElement>("[name=message]")!.value).toBe("hello");
  expect(outer).not.toHaveBeenCalled();
});
