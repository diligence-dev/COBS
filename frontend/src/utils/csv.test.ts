import { describe, expect, it } from "vitest";
import { csvBlob } from "./csv";

const text = (blob: Blob) => blob.text();

describe("csvBlob", () => {
  it("writes a header and rows with a BOM, separated by semicolons", async () => {
    const blob = csvBlob(["username", "Frage"], [["max", "Burn"], ["eva", ""]]);

    expect(await text(blob)).toBe("username;Frage\r\nmax;Burn\r\neva;\r\n");
    expect(new Uint8Array(await blob.arrayBuffer()).slice(0, 3)).toEqual(
      new Uint8Array([0xef, 0xbb, 0xbf])
    );
    expect(blob.type).toBe("text/csv;charset=utf-8");
  });

  it("quotes cells with semicolons, commas, quotes or line breaks", async () => {
    const blob = csvBlob(["a", "b"], [['x;y', 'say "hi"'], ["line\nbreak", "plain"]]);

    expect(await text(blob)).toBe(
      'a;b\r\n"x;y";"say ""hi"""\r\n"line\nbreak";plain\r\n'
    );
  });

  it("quotes a cell with commas so it stays in one cell", async () => {
    const answer = "I would like to do couchsurfing in Potsdam, I would like to sleep at the venue";
    const blob = csvBlob(["answer"], [[answer]]);

    expect(await text(blob)).toBe(`answer\r\n"${answer}"\r\n`);
  });

  it("stops a spreadsheet from running a cell as a formula", async () => {
    const blob = csvBlob(
      ["value"],
      [["=SUM(A1)"], ["+x"], ["-x"], ["@x"], ["\tx"], ["\rx"]]
    );

    expect(await text(blob)).toBe(
      "value\r\n'=SUM(A1)\r\n'+x\r\n'-x\r\n'@x\r\n'\tx\r\n\"'\rx\"\r\n"
    );
  });
});
