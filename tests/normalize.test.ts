import { describe, expect, test } from "bun:test";
import {
  companyTokens,
  exportDateFromName,
  noProfileKey,
  normalizeCompany,
  normalizeProfileUrl,
  parseDayMonYear,
  parseIsoDate,
  parseUsShortDate,
  parseUtcTimestamp,
} from "../src/core/normalize";

describe("dates", () => {
  test("parseDayMonYear parses 07 Dec 2026", () => {
    expect(parseDayMonYear("07 Dec 2026")).toBe("2026-12-07");
  });
  test("31 Feb 2026 is null", () => {
    expect(parseDayMonYear("31 Feb 2026")).toBeNull();
  });
  test("07 Déc 2026 is null", () => {
    expect(parseDayMonYear("07 Déc 2026")).toBeNull();
  });
  test("parseUtcTimestamp handles dash and slash forms", () => {
    expect(parseUtcTimestamp("2026-12-14 15:26:56 UTC")).toBe("2026-12-14T15:26:56Z");
    expect(parseUtcTimestamp("2025/08/31 20:34:44 UTC")).toBe("2025-08-31T20:34:44Z");
  });
  test("2026-13-01 00:00:00 UTC is null", () => {
    expect(parseUtcTimestamp("2026-13-01 00:00:00 UTC")).toBeNull();
  });
  test("full-width digits are rejected", () => {
    expect(parseUtcTimestamp("２０２６-12-01 00:00:00 UTC")).toBeNull();
    expect(parseDayMonYear("０７ Dec 2026")).toBeNull();
  });
  test("parseUsShortDate handles time and date-only forms", () => {
    expect(parseUsShortDate("10/12/26, 3:45 PM")).toBe("2026-10-12");
    expect(parseUsShortDate("12/7/26")).toBe("2026-12-07");
  });
  test("2/30/26, 1:00 AM is null", () => {
    expect(parseUsShortDate("2/30/26, 1:00 AM")).toBeNull();
  });
  test("exportDateFromName parses MM-DD-YYYY", () => {
    expect(exportDateFromName("Complete_LinkedInDataExport_12-15-2026.zip.zip")).toBe("2026-12-15");
    expect(exportDateFromName("Basic_LinkedInDataExport_12-14-2026")).toBe("2026-12-14");
    expect(exportDateFromName("export.zip")).toBeNull();
    expect(exportDateFromName("x_13-40-2026.zip")).toBeNull();
  });
  test("parseIsoDate validates", () => {
    expect(parseIsoDate("2026-12-21")).toBe("2026-12-21");
    expect(parseIsoDate("2026-02-30")).toBeNull();
    expect(parseIsoDate("12/21/2026")).toBeNull();
  });
});

describe("profile URLs", () => {
  test("%E0%A4%A slug is null", () => {
    expect(normalizeProfileUrl("https://www.linkedin.com/in/%E0%A4%A")).toBeNull();
  });
  test("evil.com/in/x is null", () => {
    expect(normalizeProfileUrl("evil.com/in/x")).toBeNull();
    expect(normalizeProfileUrl("https://www.linkedin.com.evil.com/in/x")).toBeNull();
  });
  test("de.linkedin.com/in/ada normalizes", () => {
    expect(normalizeProfileUrl("https://de.linkedin.com/in/ada/")).toBe("linkedin.com/in/ada");
  });
  test("jos%C3%A9-m decodes", () => {
    expect(normalizeProfileUrl("https://www.linkedin.com/in/jos%C3%A9-m?trk=x")).toBe(
      "linkedin.com/in/josé-m",
    );
  });
  test("case, scheme and www are normalized", () => {
    expect(normalizeProfileUrl("HTTP://WWW.LinkedIn.com/in/Test-Ada")).toBe(
      "linkedin.com/in/test-ada",
    );
    expect(normalizeProfileUrl("www.linkedin.com/in/test-ada")).toBe("linkedin.com/in/test-ada");
    expect(normalizeProfileUrl("")).toBeNull();
  });
  test("noProfileKey is stable and prefixed", () => {
    const a = noProfileKey("Finn", "Fixture", "2021-05-05");
    expect(a).toMatch(/^noprofile:[0-9a-f]{16}$/);
    expect(noProfileKey(" finn", "FIXTURE ", "2021-05-05")).toBe(a);
  });
});

describe("companies", () => {
  test("company suffixes and punctuation removed", () => {
    expect(normalizeCompany("Acme, Inc.")).toBe("acme");
    expect(normalizeCompany("Globex Corporation")).toBe("globex");
    expect(normalizeCompany("Initech LLC")).toBe("initech");
    expect(normalizeCompany("  Umbrella   Co. Ltd ")).toBe("umbrella");
    expect(normalizeCompany("Company")).toBe("company");
  });
  test("ampersand becomes and", () => {
    expect(normalizeCompany("Stark & Sons")).toBe("stark and sons");
  });
  test("companyTokens splits", () => {
    expect(companyTokens("acme robotics")).toEqual(["acme", "robotics"]);
    expect(companyTokens("")).toEqual([]);
  });
});
