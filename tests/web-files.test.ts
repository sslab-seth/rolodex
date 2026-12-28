import { describe, expect, test } from "bun:test";
import {
  type CompanyCandidate,
  type Outreach,
  type OutreachStage,
  openExportBytes,
  openExportFiles,
  type PathReason,
} from "../src/core/index";
import { toZip } from "../src/sample/generate";
import { AppError } from "../src/web/client";
import { readDrop, readPick } from "../src/web/files";
import {
  autoTick,
  backupCounts,
  candidateNote,
  errorText,
  fileSlug,
  followUpText,
  foundText,
  hashFor,
  lastBackupText,
  linkedInPeopleSearch,
  NAV_ITEMS,
  type NavItem,
  navSection,
  nextStep,
  type Page,
  parseRoute,
  pathStageText,
  profileHref,
  reasonText,
  restoreSummary,
  samplePaste,
  splitName,
  stageText,
} from "../src/web/views";
import { fixtureFiles } from "./helpers";

type Tree = { [name: string]: string | Tree };

/** A fake dropped file or folder. Folders hand out two children per `readEntries` call. */
function entry(name: string, node: string | Tree): FileSystemEntry {
  if (typeof node === "string") {
    return {
      name,
      isFile: true,
      isDirectory: false,
      file: (ok: (f: File) => void) => ok(new File([node], name)),
    } as unknown as FileSystemEntry;
  }
  return {
    name,
    isFile: false,
    isDirectory: true,
    createReader() {
      const left = Object.entries(node).map(([n, c]) => entry(n, c));
      return {
        readEntries: (ok: (e: FileSystemEntry[]) => void) =>
          setTimeout(() => ok(left.splice(0, 2)), 0),
      };
    },
  } as unknown as FileSystemEntry;
}

const item = (name: string, node: string | Tree): DataTransferItem =>
  ({
    kind: "file",
    webkitGetAsEntry: () => entry(name, node),
    getAsFile: () => new File([typeof node === "string" ? node : ""], name),
  }) as unknown as DataTransferItem;

const FOLDER = "Complete_LinkedInDataExport_12-15-2026";

describe("web files", () => {
  test("folder reader drains every batch", async () => {
    const tree: Tree = {};
    for (let i = 0; i < 7; i++) tree[`file${i}.csv`] = "x";
    const input = await readDrop([item(FOLDER, tree)]);
    expect(input).toMatchObject({ kind: "folder", name: FOLDER });
    expect(input.kind === "folder" && input.files.map((f) => f.path)).toEqual(
      Array.from({ length: 7 }, (_, i) => `${FOLDER}/file${i}.csv`),
    );
  });

  test("all drop entries are taken before awaiting", async () => {
    let open = true;
    let taken = 0;
    const items = ["Connections.csv", "messages.csv", "Invitations.csv"].map(
      (name) =>
        ({
          kind: "file",
          webkitGetAsEntry: () => (open ? entry(name, "x") : null),
          getAsFile: () => {
            if (!open) return null;
            taken++;
            return new File(["x"], name);
          },
        }) as unknown as DataTransferItem,
    );
    const pending = readDrop(items);
    open = false; // the browser empties the list once the drop event ends
    const input = await pending;
    expect(taken).toBe(3);
    expect(input.kind === "folder" && input.files).toHaveLength(3);
  });

  test("paths deeper than three segments are skipped", async () => {
    const tree: Tree = { "a.csv": "x", sub: { "b.csv": "x", deep: { "c.csv": "x" } } };
    const dropped = await readDrop([item("top", tree)]);
    const paths = ["top/a.csv", "top/sub/b.csv"];
    expect(dropped.kind === "folder" && dropped.files.map((f) => f.path)).toEqual(paths);

    const picked = readPick(
      [...paths, "top/sub/deep/c.csv"].map((p) => {
        const f = new File(["x"], p.split("/").pop() as string);
        Object.defineProperty(f, "webkitRelativePath", { value: p });
        return f;
      }),
    );
    expect(picked.kind === "folder" && picked.files.map((f) => f.path)).toEqual(paths);
    expect(picked).toMatchObject({ name: "top" });
  });

  test("rebuilt folder imports the same as its zip", async () => {
    const files = fixtureFiles();
    const tree: Tree = { ...Object.fromEntries(files), "Profile.csv": "never read" };
    const input = await readDrop([item(FOLDER, tree)]);
    if (input.kind !== "folder") throw new Error("expected a folder");
    // What the Worker does with it (handler.ts).
    const src = await openExportFiles(
      input.files.map(({ path, file }) => ({
        name: path.split("/").pop() as string,
        size: file.size,
        webkitRelativePath: path,
        arrayBuffer: () => {
          if (path.endsWith("Profile.csv")) throw new Error("opened a file off the allowlist");
          return file.arrayBuffer();
        },
      })),
      { sourceName: input.name },
    );
    const zip = await openExportBytes(toZip(files), `${FOLDER}.zip`);
    expect(src.sha256).toBe(zip.sha256);
    expect(src.exportDate).toBe(zip.exportDate);
  });

  test("a single zip is passed on; several exports or none are refused", async () => {
    expect(await readDrop([item("a.zip", "x")])).toMatchObject({ kind: "zip" });
    expect(readPick([new File(["x"], "a.zip")])).toMatchObject({ kind: "zip" });
    const code = async (items: DataTransferItem[]) =>
      readDrop(items).then(
        () => "ok",
        (e) => (e as AppError).code,
      );
    expect(await code([item("a.zip", "x"), item("b.zip", "x")])).toBe("TOO_MANY");
    expect(await code([item("a", {}), item("b.zip", "x")])).toBe("TOO_MANY");
    expect(await code([{ kind: "string" } as DataTransferItem])).toBe("NO_FILES");
  });
});

describe("web routes and wording", () => {
  test("routes survive a round trip", () => {
    for (const source of ["mine", "sample"] as const) {
      for (const page of [
        { name: "home" },
        { name: "company", company: "A/B & Søns, 100%" },
        { name: "contact", contactId: 42 },
        { name: "search", text: "sample" },
      ] as const) {
        expect(parseRoute(hashFor(source, page))).toEqual({ source, page });
      }
    }
  });

  test("malformed hashes go to the dashboard", () => {
    for (const h of ["", "#", "#main", "#/company", "#/company/", "#/company/%E0%A4%A", "#/x/y"]) {
      expect(parseRoute(h), h).toEqual({ source: "mine", page: { name: "home" } });
    }
    for (const h of ["#/contact/abc", "#/contact/-1", "#/contact/1/2", "#/contact/1e3"]) {
      expect(parseRoute(h).page, h).toEqual({ name: "home" });
    }
    expect(parseRoute("#/sample")).toEqual({ source: "sample", page: { name: "home" } });
  });

  test("errors use plain wording, never the underlying message", () => {
    const cli = "could not determine export date; pass --export-date YYYY-MM-DD";
    for (const code of ["USAGE_ERROR", "ARCHIVE_ERROR", "INTERNAL", "SOMETHING_NEW"]) {
      expect(errorText(new AppError(code, cli))).not.toContain("--");
    }
    expect(errorText(new Error("secret"))).not.toContain("secret");
  });

  test("routes: #/add and #/add/<name>, also under #/sample/", () => {
    expect(parseRoute("#/add")).toEqual({ source: "mine", page: { name: "add", text: "" } });
    expect(parseRoute("#/add/")).toEqual({ source: "mine", page: { name: "add", text: "" } });
    expect(parseRoute("#/sample/add")).toEqual({
      source: "sample",
      page: { name: "add", text: "" },
    });
    expect(parseRoute("#/add/Zo%C3%AB%20%C3%91and%C3%BA")).toEqual({
      source: "mine",
      page: { name: "add", text: "Zoë Ñandú" },
    });
    for (const source of ["mine", "sample"] as const) {
      for (const text of ["", "Zoë Ñandú", "A/B & <img src=x>"]) {
        const page = { name: "add", text } as const;
        expect(parseRoute(hashFor(source, page))).toEqual({ source, page });
      }
    }
    expect(hashFor("mine", { name: "add", text: "" })).toBe("#/add");
    expect(parseRoute("#/add/a/b").page).toEqual({ name: "home" });
    expect(parseRoute("#/add/%E0%A4%A").page).toEqual({ name: "home" });
  });

  test("errorText covers PERSON_EXISTS and the new UsageErrors without quoting messages", () => {
    const codes = [
      "PERSON_EXISTS",
      "NAME_REQUIRED",
      "NAME_TOO_LONG",
      "NOT_A_PROFILE_LINK",
      "ONLY_ADDED_BY_YOU",
      "MERGE_NOT_ALLOWED",
      "HOW_KNOWN_TOO_LONG",
      "CONTACT_NOT_FOUND",
    ];
    const generic = errorText(new AppError("SOMETHING_NEW", "x"));
    for (const code of codes) {
      const text = errorText(new AppError(code, "secret message", 7));
      expect(text, code).not.toBe(generic);
      expect(text).not.toContain("secret");
    }
  });

  test("reasonText words every reason kind", () => {
    const role = "Product Manager";
    const cases: [PathReason, string][] = [
      [{ kind: "strength", value: 4, yours: true }, "you know them well (4 of 5, yours)"],
      [{ kind: "strength", value: 2, yours: true }, "strength 2 of 5 (yours)"],
      [{ kind: "strength", value: 2, yours: false }, "estimated 2 of 5"],
      [{ kind: "former" }, "used to work there"],
      [{ kind: "role", closeness: "same" }, "same role as the Product Manager you're after"],
      [{ kind: "role", closeness: "related" }, "related to the Product Manager you're after"],
      [{ kind: "no-title" }, "no title on record: fill it in"],
      [{ kind: "lead" }, "senior: may be hiring"],
      [{ kind: "recent", last: "2026-11-01T10:00:00Z" }, "in touch in the last year"],
      [{ kind: "contact", last: "2025-01-15T12:00:00Z" }, "last in touch Jan 2025"],
      [{ kind: "no-contact" }, "no messages on record"],
      [{ kind: "added-by-you" }, "you added them"],
    ];
    for (const [r, text] of cases) expect(reasonText(r, role)).toBe(text);
  });

  test("errorText covers ROLE_EMPTY, ROLE_TOO_LONG, TARGET_NOT_FOUND", () => {
    const generic = errorText(new AppError("SOMETHING_NEW", "x"));
    for (const code of ["ROLE_EMPTY", "ROLE_TOO_LONG", "TARGET_NOT_FOUND"]) {
      const text = errorText(new AppError(code, "secret message"));
      expect(text, code).not.toBe(generic);
      expect(text).not.toContain("secret");
    }
    expect(errorText(new AppError("ROLE_TOO_LONG", "x"))).toContain("200");
  });

  test("people wording: counts, restore lines, name splitting and file names", () => {
    expect(backupCounts(1, 0, 2)).toBe("notes on 1 person, companies for 0 people and 2 targets");
    expect(backupCounts(1, 0, 2, 3)).toBe(
      "notes on 1 person, companies for 0 people and 2 targets, and 3 people you added",
    );
    const r = {
      restored: 0,
      kept: 0,
      rolesRestored: 0,
      rolesKept: 0,
      notFound: [],
      targetsAdded: 0,
      rolesForTargets: 0,
      searchRoleRestored: false,
      peopleAdded: 2,
      peopleDeleted: 1,
      namesRestored: 1,
      outreachRestored: 0,
      outreachKept: 0,
      pitchRestored: false,
      applicationsRestored: 0,
      applicationsKept: 0,
      reconnectSkipsRestored: 0,
    };
    expect(restoreSummary(r).slice(1)).toEqual([
      "Added 2 people you had added by hand.",
      "Restored 1 name you had fixed.",
      "Removed 1 person you had deleted, as the file says.",
    ]);
    expect(
      restoreSummary({ ...r, peopleAdded: 0, peopleDeleted: 0, namesRestored: 0 }),
    ).toHaveLength(1);
    expect(splitName(" Mary  Ann van Dijk ")).toEqual({ first: "Mary Ann van", last: "Dijk" });
    expect(splitName("Zoë")).toEqual({ first: "Zoë", last: "" });
    expect(splitName("")).toEqual({ first: "", last: "" });
    expect(fileSlug("Zoë Ñandú")).toBe("zoe-nandu");
    expect(fileSlug("<img src=x onerror=alert(1)>")).toBe("img-src-x-onerror-alert-1");
    expect(fileSlug("李小龍")).toBe("person");
    expect(fileSlug("../../etc")).toBe("etc");
  });

  test("routes: #/outreach and #/sample/outreach", () => {
    expect(parseRoute("#/outreach")).toEqual({ source: "mine", page: { name: "outreach" } });
    expect(parseRoute("#/sample/outreach")).toEqual({
      source: "sample",
      page: { name: "outreach" },
    });
    expect(hashFor("mine", { name: "outreach" })).toBe("#/outreach");
    expect(hashFor("sample", { name: "outreach" })).toBe("#/sample/outreach");
    expect(parseRoute("#/applications")).toEqual({
      source: "mine",
      page: { name: "applications" },
    });
    expect(parseRoute("#/sample/application/12")).toEqual({
      source: "sample",
      page: { name: "application", id: 12 },
    });
    expect(parseRoute("#/application/x")).toEqual({ source: "mine", page: { name: "home" } });
    expect(parseRoute("#/applications/x")).toEqual({ source: "mine", page: { name: "home" } });
    expect(hashFor("mine", { name: "application", id: 12 })).toBe("#/application/12");
    expect(hashFor("sample", { name: "applications" })).toBe("#/sample/applications");
    expect(parseRoute("#/outreach/x").page).toEqual({ name: "home" });
  });

  test("stageText and followUpText", () => {
    expect(
      (["contacted", "replied", "meeting", "referral", "applied", "closed"] as const).map(
        stageText,
      ),
    ).toEqual(["Contacted", "Replied", "Meeting", "Referral", "Applied", "Closed"]);
    expect(followUpText("2026-12-22", "2026-12-22")).toBe("today");
    expect(followUpText("2026-12-26", "2026-12-28")).toBe("due since Dec 26");
    for (const [day, now] of [
      ["2026-12-26", "2026-12-28"],
      ["2026-12-28", "2026-12-28"],
      ["2026-12-30", "2026-12-28"],
    ] as const) {
      expect(followUpText(day, now)).not.toContain("overdue");
    }
    expect(followUpText("2026-12-28", "2026-12-22")).toBe("Dec 28");
    expect(followUpText(null, "2026-12-22")).toBe("None");
    expect(pathStageText({ stage: "contacted", followUpOn: "2026-12-28", due: false })).toBe(
      "Contacted · follow up Dec 28",
    );
    expect(pathStageText({ stage: "contacted", followUpOn: "2026-12-20", due: true })).toBe(
      "Contacted · follow up today",
    );
    expect(pathStageText({ stage: "meeting", followUpOn: null, due: false })).toBe("Meeting");
  });

  test("nextStep: start, follow up or nothing", () => {
    const today = "2026-12-28";
    const o = (stage: OutreachStage, followUpOn: string | null): Outreach => ({
      stage,
      company: null,
      startedOn: "2026-12-20",
      stageOn: "2026-12-20",
      followUpOn,
      updatedAt: "2026-12-20T00:00:00.000Z",
      events: [],
    });
    expect(nextStep(null, today)).toBe("start");
    expect(nextStep(o("contacted", today), today)).toBe("followUp");
    expect(nextStep(o("contacted", "2026-12-26"), today)).toBe("followUp");
    expect(nextStep(o("contacted", "2027-01-04"), today)).toBeNull();
    expect(nextStep(o("replied", null), today)).toBeNull();
    expect(nextStep(o("closed", null), today)).toBeNull();
  });

  test("errorText covers BAD_STAGE, BAD_DATE, PITCH_TOO_LONG, NO_OUTREACH", () => {
    const generic = errorText(new AppError("SOMETHING_NEW", "x"));
    for (const code of ["BAD_STAGE", "BAD_DATE", "PITCH_TOO_LONG", "NO_OUTREACH"]) {
      const text = errorText(new AppError(code, "secret message"));
      expect(text, code).not.toBe(generic);
      expect(text).not.toContain("secret");
    }
    expect(errorText(new AppError("BAD_DATE", "x"))).toBe("Use a date like 2026-12-28.");
    expect(errorText(new AppError("PITCH_TOO_LONG", "x"))).toContain("500");
  });

  test("restoreSummary mentions outreach and pitch", () => {
    const r = {
      restored: 0,
      kept: 0,
      rolesRestored: 0,
      rolesKept: 0,
      notFound: [],
      targetsAdded: 0,
      rolesForTargets: 0,
      searchRoleRestored: false,
      peopleAdded: 0,
      peopleDeleted: 0,
      namesRestored: 0,
      outreachRestored: 2,
      outreachKept: 1,
      pitchRestored: true,
      applicationsRestored: 0,
      applicationsKept: 0,
      reconnectSkipsRestored: 0,
    };
    expect(restoreSummary(r).slice(1)).toEqual([
      "Restored outreach for 2 people.",
      "Restored your pitch.",
    ]);
    expect(restoreSummary({ ...r, outreachRestored: 0, pitchRestored: false })).toHaveLength(1);
  });

  test("only LinkedIn profile addresses become links", () => {
    expect(profileHref("linkedin.com/in/test-ada")).toBe("https://linkedin.com/in/test-ada");
    for (const bad of [null, "", "javascript:alert(1)", "evil.example/linkedin.com/in/x"]) {
      expect(profileHref(bad)).toBeNull();
    }
  });

  test("routes: #/data and #/sample/data", () => {
    expect(parseRoute("#/data")).toEqual({ source: "mine", page: { name: "data" } });
    expect(parseRoute("#/sample/data")).toEqual({ source: "sample", page: { name: "data" } });
    expect(hashFor("mine", { name: "data" })).toBe("#/data");
    expect(hashFor("sample", { name: "data" })).toBe("#/sample/data");
    expect(parseRoute("#/data/x").page).toEqual({ name: "home" });
  });

  test("lastBackupText", () => {
    expect(lastBackupText(null)).toBe("Last backup: never");
    expect(lastBackupText("2026-12-20T15:30:00.000Z")).toBe("Last backup: Dec 20, 2026");
  });

  test("routes: #/fill/<company> and #/sample/fill/<company>; #/fill stays the fill-in page", () => {
    expect(parseRoute("#/fill")).toEqual({ source: "mine", page: { name: "fill" } });
    expect(parseRoute("#/fill/Acme%2C%20Inc.")).toEqual({
      source: "mine",
      page: { name: "fillCompany", company: "Acme, Inc." },
    });
    expect(parseRoute("#/sample/fill/Acme")).toEqual({
      source: "sample",
      page: { name: "fillCompany", company: "Acme" },
    });
    for (const source of ["mine", "sample"] as const) {
      for (const company of ["Acme", "A/B & Søns, 100%", "<img src=x>"]) {
        const page = { name: "fillCompany", company } as const;
        expect(parseRoute(hashFor(source, page))).toEqual({ source, page });
      }
    }
    expect(hashFor("sample", { name: "fillCompany", company: "A/B" })).toBe("#/sample/fill/A%2FB");
    expect(parseRoute("#/fill/%20").page).toEqual({ name: "home" });
    expect(parseRoute("#/fill/a/b").page).toEqual({ name: "home" });
  });

  test("fill a company: PASTE_TOO_LARGE is worded, and rows, finds and the sample paste never quote a paste", () => {
    expect(errorText(new AppError("PASTE_TOO_LARGE", "pasted text is too long"))).toBe(
      "That's more text than one page of results. Paste one page at a time.",
    );
    const base: CompanyCandidate = {
      id: 1,
      name: "Ada Example",
      profileUrl: null,
      isConnection: true,
      addedByYou: false,
      current: null,
      here: false,
      strength: null,
      estimate: 1,
      interactions: 0,
      lastInteraction: null,
    };
    const at = (company: string, byYou: boolean, here = false): CompanyCandidate => ({
      ...base,
      here,
      current: { company, title: null, byYou },
    });
    expect(candidateNote(base)).toBe("no company yet");
    expect(candidateNote(at("Acme", true, true))).toBe("already here");
    expect(candidateNote(at("Globex", true))).toBe("you entered Globex");
    expect(candidateNote(at("Globex", false))).toBe("Globex (from your exports)");
    expect(autoTick(base)).toBe(true);
    expect(autoTick(at("Globex", false))).toBe(true);
    expect(autoTick(at("Acme", true, true))).toBe(true);
    expect(autoTick(at("Globex", true))).toBe(false);

    expect(foundText({ ids: [], shared: [] }, 0)).toEqual([
      "No names from your rolodex found. Tick people below instead.",
    ]);
    expect(foundText({ ids: [1, 2, 3], shared: [[4, 5]] }, 1)).toEqual([
      "Found 3 people.",
      "1 of them has a different company you entered, so isn't ticked. Tick them if they moved.",
      "1 name belongs to more than one person: pick the right one.",
    ]);
    expect(foundText({ ids: [1], shared: [] }, 0)).toEqual(["Found 1 person."]);

    const people = ["Ada Example", "Ben Sample", "Ada Example", "Zoë Ñandú"].map((name, i) => ({
      ...base,
      id: i + 1,
      name,
    }));
    const paste = samplePaste(people);
    expect(paste).toContain("View Ben Sample’s profile");
    expect(paste).toContain("Zoë Ñandú");
    expect(paste).not.toContain("Ada Example");
    expect(linkedInPeopleSearch("A&B Co")).toBe(
      "https://www.linkedin.com/search/results/people/?network=%5B%22F%22%5D&keywords=A%26B%20Co",
    );
  });
});

describe("navigation", () => {
  const sections: [Page, NavItem | null][] = [
    [{ name: "home" }, "home"],
    [{ name: "fill" }, "home"],
    [{ name: "fillCompany", company: "Acme" }, "home"],
    [{ name: "targets" }, "targets"],
    [{ name: "outreach" }, "outreach"],
    [{ name: "applications" }, "applications"],
    [{ name: "application", id: 7 }, "applications"],
    [{ name: "data" }, "data"],
    [{ name: "add", text: "" }, "add"],
    [{ name: "add", text: "Zoë Ñandú" }, "add"],
    [{ name: "contact", contactId: 42 }, null],
    [{ name: "company", company: "Acme" }, null],
    [{ name: "search", text: "sample" }, null],
  ];

  test("every page belongs to one bar item, or none", () => {
    for (const [page, section] of sections) {
      expect(navSection(page), page.name).toBe(section);
    }
  });

  test("every page survives a round trip, in both sources", () => {
    for (const source of ["mine", "sample"] as const) {
      for (const [page] of sections) {
        expect(parseRoute(hashFor(source, page))).toEqual({ source, page });
      }
    }
  });

  test("the bar lists the brief's items in order, Add a person last", () => {
    expect(NAV_ITEMS.map(([item, label]) => [item, label])).toEqual([
      ["home", "Your network"],
      ["targets", "Targets"],
      ["outreach", "Outreach"],
      ["applications", "Applications"],
      ["data", "Your data"],
      ["add", "Add a person"],
    ]);
  });
});
