// firestore.rules と、セキュリティ資料（Docs/security.md・Docs/data-model.md）の食い違いを検出する。
// ルールを変えたのに資料を直し忘れると、ここで失敗する。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const rules = readFileSync("firestore.rules", "utf8");
const security = readFileSync("Docs/security.md", "utf8");
const dataModel = readFileSync("Docs/data-model.md", "utf8");

/** ルールの match ブロックの中身（次の同じ深さの match まで） */
function block(name) {
  const start = rules.indexOf(`match /${name}/`);
  expect(start, `ルールに ${name} がない`).toBeGreaterThan(-1);
  return rules.slice(start, rules.indexOf("\n    match /", start + 1));
}

/** ルールの hasOnly([...]) に並んだ項目 */
function allowedFields(name) {
  const m = block(name).match(/hasOnly\(\[([^\]]+)\]\)/);
  return m[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1)).sort();
}

/** data-model.md の「## name」節の表の 1 列目（a / b のように複数並ぶ書き方も展開） */
function documentedFields(heading) {
  const start = dataModel.indexOf(`## ${heading}`);
  expect(start, `data-model.md に ## ${heading} がない`).toBeGreaterThan(-1);
  const end = dataModel.indexOf("\n## ", start + 1);
  const section = dataModel.slice(start, end === -1 ? undefined : end);
  return section.split("\n")
    .filter((l) => /^\| [a-zA-Z]/.test(l) && !l.startsWith("| フィールド"))
    .flatMap((l) => l.split("|")[1].split("/").map((s) => s.trim()))
    .sort();
}

const collections = [...rules.matchAll(/^ {4}match \/([a-zA-Z]+)\//gm)].map((m) => m[1]);

describe("ルールと資料の一致", () => {
  it("ルールにあるコレクションは、すべて security.md の表と data-model.md に載っている", () => {
    expect(collections.sort()).toEqual(["heartRates", "invites", "rateLimits", "sharing", "users"]);
    for (const c of collections) {
      expect(security, `security.md に ${c}`).toContain(`| \`${c}\``);
      expect(dataModel, `data-model.md に ${c}`).toMatch(new RegExp(`^## ${c}/`, "m"));
    }
  });

  it("書き込める項目がルールと data-model.md で同じ", () => {
    expect(documentedFields("heartRates/")).toEqual(allowedFields("heartRates"));
    expect(documentedFields("users/")).toEqual(allowedFields("users"));
    expect(documentedFields("sharing/")).toEqual(allowedFields("sharing"));
    expect(documentedFields("invites/")).toEqual(allowedFields("invites"));
  });

  it("source の値がルールと data-model.md で同じ", () => {
    const inRules = block("heartRates").match(/source in \[([^\]]+)\]/)[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1));
    const row = dataModel.split("\n").find((l) => l.startsWith("| source"));
    const inDoc = row.match(/`([a-z_]+)`/g).map((s) => s.slice(1, -1));
    expect(inDoc.sort()).toEqual(inRules.sort());
  });

  it("レート制限の秒数がルールと資料で同じ", () => {
    const m = rules.match(/action == 'invite' \? (\d+) : (\d+)/);
    const [invite, join] = [m[1], m[2]];
    expect(security).toContain(`招待コードの発行 | **サーバー（ルール）** | 1 人あたり ${invite} 秒に 1 回`);
    expect(security).toContain(`招待コードでの参加 | **サーバー（ルール）** | 1 人あたり ${join} 秒に 1 回`);
    expect(dataModel).toContain(`\`invite\` は ${invite} 秒、\`join\` は ${join} 秒`);
  });

  it("心拍の値の範囲と時刻の範囲がルールと資料で同じ", () => {
    const hr = block("heartRates");
    const min = hr.match(/heartRate >= (\d+)/)[1];
    const max = hr.match(/heartRate <= (\d+)/)[1];
    expect(dataModel).toContain(`bpm（${min}〜${max}）`);
    const past = hr.match(/request\.time - duration\.value\((\d+), 'd'\)/)[1];
    const future = hr.match(/request\.time \+ duration\.value\((\d+), 'm'\)/)[1];
    expect(dataModel).toContain(`${past} 日前〜${future} 分後`);
    expect(security).toContain(`${past} 日前〜${future} 分後`);
  });

  it("招待コードの期限の上限がルールと資料で同じ", () => {
    const h = block("invites").match(/request\.time \+ duration\.value\((\d+), 'h'\)/)[1];
    expect(dataModel).toContain(`${h} 時間以内`);
  });

  it("メール確認を求めていないのは users だけ（資料の説明どおり）", () => {
    for (const c of collections) {
      const body = block(c);
      const rulesLines = body.split("\n").filter((l) => /allow /.test(l));
      const allUseVerified = rulesLines.every((l) => /verified\(\)|isVerifiedUser|if false/.test(l));
      if (c === "users") expect(body).not.toMatch(/verified/);
      else expect(allUseVerified, `${c} の allow にメール確認がない`).toBe(true);
    }
  });
});
