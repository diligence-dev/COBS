import { describe, expect, it } from "vitest";
import type { SignupQuestion } from "../api/types";
import {
  answerableQuestions, invalidEmails, localizedQuestion, missingRequired, pick, questionProblem,
} from "./signupQuestions";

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
  system_key: null,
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

describe("answerableQuestions", () => {
  const lockedEmail: SignupQuestion = {
    ...question, id: "le", kind: "email", options: [], system_key: "email",
  };
  const lockedAmount: SignupQuestion = {
    ...question, id: "la", kind: "text", options: [], system_key: "amount",
  };
  const regular: SignupQuestion = { ...question, id: "r", options: [], system_key: null };

  it("drops only the locked email question", () => {
    expect(answerableQuestions([lockedEmail, lockedAmount, regular])).toEqual([lockedAmount, regular]);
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
    expect(missingRequired([question], { q1: ["0"] })).toEqual([]);
    expect(missingRequired([{ ...text, required: false }], {})).toEqual([]);
  });

  it("skips the locked email question", () => {
    const lockedEmail: SignupQuestion = {
      ...text, id: "le", kind: "email", required: true, system_key: "email",
    };
    expect(missingRequired([lockedEmail], {})).toEqual([]);
  });
});

describe("questionProblem", () => {
  const { id: _id, ...draft } = question;

  it("questionProblem names what makes a question unanswerable", () => {
    expect(questionProblem({ ...draft, text_de: " ", text_en: "" })).toBe("noText");
    expect(questionProblem({ ...draft, text_en: "" })).toBe("noText");
    expect(questionProblem({ ...draft, text_de: "", text_en: "Question" })).toBe("noText");
    expect(questionProblem({ ...draft, options: [] })).toBe("noOptions");
    expect(questionProblem({ ...draft, options: [{ de: " ", en: "" }] })).toBe("emptyOption");
    expect(questionProblem({ ...draft, options: [{ de: "Ja", en: "" }] })).toBe("emptyOption");
    expect(questionProblem({ ...draft, options: [{ de: "Ja", en: "Yes" }, { de: "Yes", en: "Yes" }] }))
      .toBe("duplicateOption");
    expect(questionProblem({ ...draft, options: [{ de: "Ja", en: "Yes" }] })).toBeNull();
    expect(questionProblem({ ...draft, kind: "text", options: [{ de: "", en: "" }] })).toBeNull();
  });

  it("checks the text first and compares options by case", () => {
    expect(questionProblem({ ...draft, text_de: "", text_en: "", options: [] })).toBe("noText");
    expect(questionProblem({ ...draft, options: [{ de: "Ja", en: "Ja" }, { de: "Ja", en: "ja" }] })).toBeNull();
  });
});

describe("invalidEmails", () => {
  const email: SignupQuestion = { ...question, id: "e", kind: "email", required: false, options: [] };
  const text: SignupQuestion = { ...question, id: "t", kind: "text", options: [] };

  it("invalidEmails finds malformed addresses and skips empty ones", () => {
    expect(invalidEmails([email], { e: "max@" })).toEqual([email]);
    expect(invalidEmails([email], { e: "max@example" })).toEqual([email]);
    expect(invalidEmails([email], { e: "max mustermann@example.org" })).toEqual([email]);
    expect(invalidEmails([email], { e: "" })).toEqual([]);
    expect(invalidEmails([email], {})).toEqual([]);
    expect(invalidEmails([email], { e: "max@example.org" })).toEqual([]);
  });

  it("checks the trimmed answer, as the server does", () => {
    expect(invalidEmails([email], { e: " max@example.org " })).toEqual([]);
    expect(invalidEmails([email], { e: "  " })).toEqual([]);
    expect(invalidEmails([email], { e: "max @example.org" })).toEqual([email]);
  });

  it("checks only e-mail questions", () => {
    expect(invalidEmails([text], { t: "max@" })).toEqual([]);
  });

  it("skips the locked email question", () => {
    const lockedEmail: SignupQuestion = { ...email, id: "le", system_key: "email" };
    expect(invalidEmails([lockedEmail], { le: "max@" })).toEqual([]);
  });
});
