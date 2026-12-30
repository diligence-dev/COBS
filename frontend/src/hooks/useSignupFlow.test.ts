import { act } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { SignupQuestion } from "../api/types";
import de from "../i18n/de.json";
import { renderHookWithProviders } from "../test/render";
import { useSignupFlow } from "./useSignupFlow";

function question(id: string, kind: SignupQuestion["kind"], required: boolean): SignupQuestion {
  return {
    id, kind, required,
    text_de: `Frage ${id}`, text_en: `Question ${id}`,
    help_de: "", help_en: "",
    options: kind === "checkboxes" ? [{ de: "Ja", en: "Yes" }] : [],
  };
}

const q1 = question("q1", "text", false);
const q2 = question("q2", "text", false);

function setup() {
  return renderHookWithProviders(() => useSignupFlow("failed"));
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
});
