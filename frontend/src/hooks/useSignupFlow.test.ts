import { act } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SignupQuestion } from "../api/types";
import { toSignupAnswers } from "../components/SignupQuestionFields";
import de from "../i18n/de.json";
import { renderHookWithProviders } from "../test/render";
import { useSignupFlow } from "./useSignupFlow";

function question(id: string, kind: SignupQuestion["kind"], required: boolean): SignupQuestion {
  return {
    id, kind, required,
    text_de: `Frage ${id}`, text_en: `Question ${id}`,
    help_de: "", help_en: "",
    options: kind === "checkboxes" ? [{ de: "Ja", en: "Yes" }] : [],
    system_key: null,
  };
}

const q1 = question("q1", "text", false);
const q2 = question("q2", "text", false);
const lockedEmail: SignupQuestion = {
  ...question("le", "email", true),
  text_de: "Mailadresse", text_en: "Mail address",
  system_key: "email",
};
const lockedAmount: SignupQuestion = {
  ...question("la", "text", true),
  text_de: "Beitrag", text_en: "Contribution",
  system_key: "amount",
};

function setup(initialEmail = "") {
  return renderHookWithProviders(() => useSignupFlow("failed", initialEmail));
}

describe("useSignupFlow", () => {
  it("begin keeps the answers after back", () => {
    const { result } = setup();

    act(() => { result.current.begin([q1, q2]); });
    act(() => { result.current.changeAnswers({ q1: "A" }); });
    act(() => { result.current.back(); });
    act(() => { result.current.begin([q1, q2]); });

    expect(result.current.step).toBe("questions");
    expect(result.current.answers.q1).toBe("A");
  });

  it("begin drops answers to questions that are gone", () => {
    const { result } = setup();

    act(() => { result.current.begin([q1, q2]); });
    act(() => { result.current.changeAnswers({ q1: "A", q2: "B" }); });
    act(() => { result.current.back(); });
    act(() => { result.current.begin([q2]); });

    expect(result.current.answers).toEqual({ q2: "B" });
  });

  it("complete rejects a malformed email and marks the field", () => {
    const email = question("e", "email", false);
    const { result } = setup();

    act(() => { result.current.begin([email]); });
    act(() => { result.current.changeAnswers({ e: "max@" }); });
    let ok = true;
    act(() => { ok = result.current.complete(); });

    expect(ok).toBe(false);
    expect(result.current.invalidIds).toEqual(["e"]);
    expect(result.current.missingIds).toEqual([]);
    expect(result.current.error).toBe(de.join.emailInvalid);
  });

  it("complete names the missing questions and marks the malformed emails as well", () => {
    const email = question("e", "email", false);
    const required = question("r", "text", true);
    const { result } = setup();

    act(() => { result.current.begin([required, email]); });
    act(() => { result.current.changeAnswers({ e: "max@" }); });
    let ok = true;
    act(() => { ok = result.current.complete(); });

    expect(ok).toBe(false);
    expect(result.current.missingIds).toEqual(["r"]);
    expect(result.current.invalidIds).toEqual(["e"]);
    expect(result.current.error).toBe(de.join.answersMissing.replace("{{questions}}", "Frage r"));
  });

  it("complete marks a blank required email as missing only", () => {
    const email = question("e", "email", true);
    const { result } = setup();

    act(() => { result.current.begin([email]); });
    act(() => { result.current.changeAnswers({ e: "  " }); });
    act(() => { result.current.complete(); });

    expect(result.current.missingIds).toEqual(["e"]);
    expect(result.current.invalidIds).toEqual([]);
  });

  it("complete accepts a valid email and editing clears the marks", () => {
    const email = question("e", "email", false);
    const { result } = setup();

    act(() => { result.current.begin([email]); });
    act(() => { result.current.changeAnswers({ e: "max@" }); });
    act(() => { result.current.complete(); });
    act(() => { result.current.changeAnswers({ e: "max@example.org" }); });

    expect(result.current.invalidIds).toEqual([]);
    expect(result.current.error).toBe("");
    let ok = false;
    act(() => { ok = result.current.complete(); });
    expect(ok).toBe(true);
  });

  it("requires amount but does not require the locked email answer", () => {
    const { result } = setup("anna@example.com");

    act(() => { result.current.begin([lockedEmail, lockedAmount], true); });
    act(() => { result.current.changeAnswers({ [lockedAmount.id]: "" }); });
    let ok = true;
    act(() => { ok = result.current.complete(); });
    expect(ok).toBe(false);
    expect(result.current.missingIds).toEqual([lockedAmount.id]);
    expect(result.current.invalidIds).toEqual([]);
    expect(result.current.error).toBe(de.join.answersMissing.replace("{{questions}}", "Beitrag"));

    act(() => { result.current.changeAnswers({ [lockedAmount.id]: "10 €" }); });
    act(() => { ok = result.current.complete(); });
    expect(ok).toBe(true);
    expect(toSignupAnswers(result.current.answers, result.current.questions))
      .toEqual([{ question_id: lockedAmount.id, text: "10 €" }]);
  });

  it("drops a typed answer to the locked email question", () => {
    const { result } = setup();

    act(() => { result.current.begin([lockedEmail, lockedAmount], true); });
    act(() => {
      result.current.changeAnswers({ [lockedEmail.id]: "typed", [lockedAmount.id]: "10 €" });
    });
    act(() => { result.current.back(); });
    act(() => { result.current.begin([lockedEmail, lockedAmount], true); });

    expect(result.current.answers).toEqual({ [lockedAmount.id]: "10 €" });
  });

  it("prefills the amount question and keeps typed and cleared answers", () => {
    const prefilled: SignupQuestion = { ...lockedAmount, prefill: " 25€ " };
    const { result } = setup("anna@example.com");

    act(() => { result.current.begin([lockedEmail, prefilled], true); });
    expect(result.current.answers[prefilled.id]).toBe("25€");
    let ok = false;
    act(() => { ok = result.current.complete(); });
    expect(ok).toBe(true);
    expect(toSignupAnswers(result.current.answers, result.current.questions))
      .toEqual([{ question_id: prefilled.id, text: "25€" }]);

    act(() => { result.current.changeAnswers({ [prefilled.id]: "30 €" }); });
    act(() => { result.current.back(); });
    act(() => { result.current.begin([lockedEmail, prefilled], true); });
    expect(result.current.answers[prefilled.id]).toBe("30 €");

    act(() => { result.current.changeAnswers({ [prefilled.id]: "" }); });
    act(() => { result.current.back(); });
    act(() => { result.current.begin([lockedEmail, prefilled], true); });
    expect(result.current.answers[prefilled.id]).toBe("");

    act(() => { ok = result.current.complete(); });
    expect(ok).toBe(false);
    expect(result.current.missingIds).toEqual([prefilled.id]);
  });
});
