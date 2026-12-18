import { describe, expect, test } from "bun:test";
import { openExportBytes, openExportFiles } from "../src/core/index";
import { toZip } from "../src/sample/generate";
import { AppError } from "../src/web/client";
import { readDrop, readPick } from "../src/web/files";
import { errorText, hashFor, parseRoute, profileHref } from "../src/web/views";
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

  test("only LinkedIn profile addresses become links", () => {
    expect(profileHref("linkedin.com/in/test-ada")).toBe("https://linkedin.com/in/test-ada");
    for (const bad of [null, "", "javascript:alert(1)", "evil.example/linkedin.com/in/x"]) {
      expect(profileHref(bad)).toBeNull();
    }
  });
});
