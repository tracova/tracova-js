// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { DSN, fakeServer } from "../../core/test/helpers";
import { captureMessage, close, flush, init } from "../src";

afterEach(() => close(0));

const page = `
  <button id="pay"><i>Pay Ada</i></button>
  <a class="nav active big" href="#x">Ada's orders</a>
  <input name="city" value="London">
  <input type="password" value="hunter2">
  <label>Agree Ada<input id="agree" type="checkbox"></label>
  <div data-tracova-block id="card"><p data-tracova-block><button id="ada-1815">Ada</button></p></div>
  <button data-testid="stops">Stop</button>
  <ul id="cart"><li><button>Remove Ada</button></li></ul>`;

const el = (s: string) => document.querySelector<HTMLElement>(s)!;
const change = (s: string) => el(s).dispatchEvent(new Event("change", { bubbles: true }));

async function steps(o = {}) {
  const srv = fakeServer();
  document.body.innerHTML = page;
  el("[data-testid=stops]").addEventListener("click", (e) => e.stopPropagation());
  init({ dsn: DSN, sessions: false, tracesSampleRate: 0, ...o });
  el("#pay i").click();
  el("a").click();
  change("[name=city]");
  change("[type=password]");
  el("label").click();
  el("#ada-1815").click();
  el("[data-testid=stops]").click();
  el("#cart button").click();
  captureMessage("done");
  await flush();
  return srv.of("event")[0].breadcrumbs.filter((b: any) => b.category.startsWith("ui.")).map((b: any) => [b.category, b.message]);
}

it("names what was clicked and changed, never its text or value", async () => {
  expect(await steps()).toEqual([
    ["ui.click", "button#pay"],
    ["ui.click", "a.nav.active"],
    ["ui.input", 'input[name="city"]'],
    ["ui.input", 'input[type="password"]'],
    ["ui.click", "input#agree"],
    ["ui.click", "div#card"],
    ["ui.click", 'button[data-testid="stops"]'],
    ["ui.click", "ul#cart > button"],
  ]);
});

it("records none when breadcrumbs are off", async () => {
  expect(await steps({ breadcrumbs: false })).toEqual([]);
});
