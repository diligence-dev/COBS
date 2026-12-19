import { describe, expect, it } from "vitest";
import type { SignupQuestion } from "../api/types";
import { localizedQuestion, missingRequired, pick } from "./signupQuestions";

const question: SignupQuestion = {
  id: "q1",
  kind: "checkboxes",
  text_de: "Welche Formate?",
  text_en: "Which formats?",
  help_de: "Mehrere möglich.",
  help_en: "Several allowed.",
  required: true,
  options: [
    { de: "Modern", en: "Modern" },
    { de: "Pauper", en: "Pauper EDH" },
  ],
};

describe("pick", () => {
  it("takes the German text for German", () => {
    expect(pick("Hallo", "Hello", "de")).toBe("Hallo");
  });

  it("takes the English text for English and its regional variants", () => {
    expect(pick("Hallo", "Hello", "en")).toBe("Hello");
    expect(pick("Hallo", "Hello", "en-GB")).toBe("Hello");
  });

  it("falls back to the other language when one side is empty", () => {
    expect(pick("", "Hello", "de")).toBe("Hello");
    expect(pick("Hallo", "", "en")).toBe("Hallo");
  });

  it("is empty when both sides are empty", () => {
    expect(pick("", "", "de")).toBe("");
  });
});

describe("localizedQuestion", () => {
  it("localizes text, help and options", () => {
    expect(localizedQuestion(question, "en")).toEqual({
      text: "Which formats?",
      help: "Several allowed.",
      options: ["Modern", "Pauper EDH"],
    });
    expect(localizedQuestion(question, "de")).toEqual({
      text: "Welche Formate?",
      help: "Mehrere möglich.",
      options: ["Modern", "Pauper"],
    });
  });

  it("falls back per field", () => {
    const partly: SignupQuestion = { ...question, help_en: "", options: [{ de: "Modern", en: "" }] };
    expect(localizedQuestion(partly, "en")).toEqual({
      text: "Which formats?",
      help: "Mehrere möglich.",
      options: ["Modern"],
    });
  });
});

describe("missingRequired", () => {
  const text: SignupQuestion = { ...question, id: "t", kind: "text", options: [] };

  it("lists required questions without an answer", () => {
    expect(missingRequired([text], {})).toEqual([text]);
    expect(missingRequired([text], { t: "   " })).toEqual([text]);
    expect(missingRequired([question], { q1: [] })).toEqual([question]);
  });

  it("ignores answered and optional questions", () => {
    expect(missingRequired([text], { t: "Burn" })).toEqual([]);
    expect(missingRequired([question], { q1: ["Modern"] })).toEqual([]);
    expect(missingRequired([{ ...text, required: false }], {})).toEqual([]);
  });
});
