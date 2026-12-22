import { expect, test } from "bun:test";
import { type Closeness, cleanRole, closeness, RolodexError, roleWords } from "../src/core/index";

test("closeness table from the prototype", () => {
  const cases: [string, string | null, Closeness, boolean][] = [
    ["PM", "Senior Product Manager", "same", true],
    ["PM", "Director of Product", "related", true],
    ["PM", "Product Designer", "related", false],
    ["Product Manager", "Senior Product Manager", "same", true],
    ["Product Manager", "Software Engineer", "different", false],
    ["Software Engineer", "Staff SWE", "same", false],
    ["Software Engineer", "Senior Developer", "related", false],
    ["Software Engineer", "Engineering Manager", "related", true],
    ["Software Engineer", "Data Engineer", "related", false],
    ["Software Engineer", "CEO", "different", false],
    ["Software Engineer", null, "unknown", false],
    ["Data Scientist", "Senior Data Scientist", "same", false],
    ["Data Scientist", "Data Analyst", "related", false],
    ["UX Designer", "Product Designer", "same", false],
    ["Recruiter", "Talent Partner", "same", false],
    ["Ingeniera de Software", "Ingeniera de Software Sénior", "same", false],
    ["Manager", "Engineering Manager", "same", true],
    ["软件工程师", "高级软件工程师", "same", false],
  ];
  for (const [wanted, title, level, lead] of cases) {
    expect({ wanted, title, ...closeness(wanted, title) }).toEqual({ wanted, title, level, lead });
  }
});

test("seniority-only and empty roles", () => {
  expect(closeness("Senior", "Senior Product Manager")).toEqual({ level: "unknown", lead: true });
  expect(closeness("Staff II", "Staff Engineer")).toEqual({ level: "unknown", lead: false });
  expect(closeness("Engineer", "")).toEqual({ level: "unknown", lead: false });
  expect(closeness("Engineer", " — ")).toEqual({ level: "unknown", lead: false });
  expect(roleWords("Head of R&D, Café")).toEqual(["head", "r", "d", "cafe"]);
});

test("cleanRole refuses empty and overlong, codes ROLE_EMPTY and ROLE_TOO_LONG", () => {
  expect(cleanRole("  Product\n Manager ")).toBe("Product Manager");
  expect(cleanRole("   ")).toBeNull();
  const code = (raw: string) => {
    try {
      cleanRole(raw);
      return "ok";
    } catch (e) {
      return e instanceof RolodexError ? e.code : "other";
    }
  };
  expect(code("&&")).toBe("ROLE_EMPTY");
  expect(code("the of")).toBe("ROLE_EMPTY");
  expect(code("x".repeat(201))).toBe("ROLE_TOO_LONG");
  expect(code("x".repeat(200))).toBe("ok");
});
