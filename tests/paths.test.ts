import { expect, test } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import { defaultDbPath } from "../src/core/node/paths";

// Expectations use POSIX paths, so these run on POSIX only; Windows CI runs the win32 ones.
const posix = process.platform !== "win32";

test("ROLODEX_DB wins", () => {
  expect(defaultDbPath({ ROLODEX_DB: "/x/r.db", XDG_DATA_HOME: "/xdg" })).toBe("/x/r.db");
});
test.if(posix)("XDG_DATA_HOME used", () => {
  expect(defaultDbPath({ XDG_DATA_HOME: "/xdg" })).toBe("/xdg/rolodex/rolodex.db");
});
test.if(posix)("falls back to home", () => {
  expect(defaultDbPath({})).toBe(join(homedir(), ".local", "share", "rolodex", "rolodex.db"));
});
test("darwin unchanged", () => {
  expect(defaultDbPath({}, "darwin")).toBe(
    join(homedir(), ".local", "share", "rolodex", "rolodex.db"),
  );
});
test("win32 uses LOCALAPPDATA", () => {
  expect(defaultDbPath({ LOCALAPPDATA: "C:\\Users\\u\\AppData\\Local" }, "win32")).toBe(
    "C:\\Users\\u\\AppData\\Local\\rolodex\\rolodex.db",
  );
});
test("win32 without LOCALAPPDATA uses the home folder", () => {
  for (const env of [{}, { LOCALAPPDATA: " " }]) {
    expect(defaultDbPath(env, "win32").endsWith("\\AppData\\Local\\rolodex\\rolodex.db")).toBe(
      true,
    );
  }
});
test("ROLODEX_DB and XDG still win on win32", () => {
  const LOCALAPPDATA = "C:\\L";
  expect(defaultDbPath({ ROLODEX_DB: "D:\\r.db", LOCALAPPDATA }, "win32")).toBe("D:\\r.db");
  expect(defaultDbPath({ XDG_DATA_HOME: "D:\\xdg", LOCALAPPDATA }, "win32")).toBe(
    join("D:\\xdg", "rolodex", "rolodex.db"),
  );
});
