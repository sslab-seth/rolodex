import { expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultDbPath } from "../src/core/node/paths";

test("ROLODEX_DB wins", () => {
  expect(defaultDbPath({ ROLODEX_DB: "/x/r.db", XDG_DATA_HOME: "/xdg" })).toBe("/x/r.db");
});
test("XDG_DATA_HOME used", () => {
  expect(defaultDbPath({ XDG_DATA_HOME: "/xdg" })).toBe("/xdg/rolodex/rolodex.db");
});
test("falls back to home", () => {
  expect(defaultDbPath({})).toBe(join(homedir(), ".local", "share", "rolodex", "rolodex.db"));
});
