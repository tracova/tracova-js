import { expect, it } from "vitest";
import { isBot } from "../src";
import agents from "./user-agents.json"; // as in Tracova's own test

it("knows a bot by its name", () => {
  expect(agents.bots.filter((a) => !isBot(a))).toEqual([]);
});

it("takes no person for one", () => {
  expect(agents.people.filter(isBot)).toEqual([]);
});
