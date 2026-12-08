import { describe, it, expect } from "vitest";
import { checkPassword, passwordRequirementMessage, PASSWORD_POLICY_TEXT } from "../web/src/password-policy.js";

describe("パスワードの条件", () => {
  it("すべて満たすと OK で、案内文は空", () => {
    expect(checkPassword("Health!2026").isValid).toBe(true);
    expect(passwordRequirementMessage("Health!2026")).toBe("");
  });

  it("足りない条件だけを名指しで案内する", () => {
    const msg = passwordRequirementMessage("healthshare");
    expect(msg).toMatch(/^パスワードは次の条件にしてください：/);
    expect(msg).toContain("大文字");
    expect(msg).toContain("数字");
    expect(msg).toContain("特殊文字");
    expect(msg).not.toContain("小文字");
    expect(msg).not.toContain("8〜128文字");
  });

  it("長さの上限・下限", () => {
    expect(checkPassword("Ab1!").missing.map((m) => m.id)).toEqual(["length"]);
    expect(checkPassword("Ab1!" + "x".repeat(130)).missing.map((m) => m.id)).toEqual(["length"]);
  });

  it("Firebase が特殊文字として扱う記号を受け付ける", () => {
    for (const c of ["^", "$", "*", ".", "_", "~", "`", "=", "+", "-", "/", "\\"]) {
      expect(checkPassword(`Health2026${c}`).isValid, c).toBe(true);
    }
  });

  it("よくある言葉は使えない", () => {
    expect(checkPassword("MyPassword1!").missing.map((m) => m.id)).toEqual(["common"]);
  });

  it("全文の案内にはすべての条件が入る", () => {
    for (const word of ["大文字", "小文字", "数字", "特殊文字", "8〜128文字"]) {
      expect(PASSWORD_POLICY_TEXT).toContain(word);
    }
  });
});
