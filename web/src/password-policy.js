// ============================================
// パスワードの条件（Firebase Authentication のパスワードポリシーと同じ）
// Firebase コンソールの設定を変えたら、ここも合わせること。
// ============================================

export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 128;

/** Firebase のポリシーで「特殊文字」として扱われる文字 */
const SPECIAL = /[\^$*.\[\]{}()?"!@#%&/\\,><':;|_~`=+\-]/;

const COMMON_WORDS = ["password", "123456", "qwerty", "abc123"];

/** 条件の一覧（画面のチェックリストもこの順で表示する） */
export const PASSWORD_RULES = [
  { id: "length", label: `${PASSWORD_MIN}〜${PASSWORD_MAX}文字`, test: (p) => p.length >= PASSWORD_MIN && p.length <= PASSWORD_MAX },
  { id: "upper", label: "大文字（A〜Z）を含める", test: (p) => /[A-Z]/.test(p) },
  { id: "lower", label: "小文字（a〜z）を含める", test: (p) => /[a-z]/.test(p) },
  { id: "digit", label: "数字（0〜9）を含める", test: (p) => /\d/.test(p) },
  { id: "special", label: "特殊文字（! @ # $ % など）を含める", test: (p) => SPECIAL.test(p) },
  { id: "common", label: "password・123456 などのよくある言葉を含めない", test: (p) => !COMMON_WORDS.some((w) => p.toLowerCase().includes(w)) }
];

/** 各条件を満たしているか */
export function checkPassword(password = "") {
  const results = PASSWORD_RULES.map((r) => ({ id: r.id, label: r.label, ok: r.test(password) }));
  const missing = results.filter((r) => !r.ok);
  return { results, missing, isValid: missing.length === 0 };
}

/** 満たしていない条件をまとめた案内文。すべて満たしていれば空文字 */
export function passwordRequirementMessage(password = "") {
  const { missing } = checkPassword(password);
  if (missing.length === 0) return "";
  return `パスワードは次の条件にしてください：${missing.map((m) => m.label).join("、")}`;
}

/** 条件の全文（Firebase 側で拒否されたときなどに表示する） */
export const PASSWORD_POLICY_TEXT =
  `パスワードは次の条件にしてください：${PASSWORD_RULES.map((r) => r.label).join("、")}`;
