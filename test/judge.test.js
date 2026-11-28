import test from "node:test";
import assert from "node:assert/strict";
import {
  buildJudgePrompt, parseJudgeReply, clampShare, JUDGE_MAX_ANSWER,
} from "../src/judge.js";

test("buildJudgePrompt: soru ve cevabı isteme koyar", () => {
  const { system, user } = buildJudgePrompt("Bir meyve söyle", "pitaya");
  assert.match(system, /JSON/);
  assert.match(user, /Bir meyve söyle/);
  assert.match(user, /pitaya/);
});

test("buildJudgePrompt: aşırı uzun girdiyi kısaltır", () => {
  const long = "a".repeat(300);
  const { user } = buildJudgePrompt(long, long);
  assert.ok(user.length < 550, `istem çok uzun: ${user.length}`);
  assert.ok(!user.includes(long));
});

test("parseJudgeReply: düz JSON", () => {
  const v = parseJudgeReply('{"fits": true, "share": 0.7, "note": "nadir"}');
  assert.deepEqual(v, { fits: true, share: 0.7, note: "nadir" });
});

test("parseJudgeReply: kod bloğu ve ek metin toleransı", () => {
  const text = 'İşte cevap:\n```json\n{"fits": true, "share": 1.4, "note": "geçerli"}\n```\nUmarım yardımcı olur.';
  const v = parseJudgeReply(text);
  assert.equal(v.fits, true);
  assert.equal(v.share, 1.4);
});

test("parseJudgeReply: uymayan cevap", () => {
  const v = parseJudgeReply('{"fits": false, "share": 0, "note": "giysi değil"}');
  assert.deepEqual(v, { fits: false, share: null, note: "giysi değil" });
});

test("parseJudgeReply: bozuk yanıtlar null döner", () => {
  for (const bad of ["", "merhaba", "{", '{"fits": "yes"}', '{"share": 1}', "{}", '{"fits": true}']) {
    assert.equal(parseJudgeReply(bad), null, `beklenmeyen yanıt: ${bad}`);
  }
  assert.equal(parseJudgeReply(null), null);
});

test("clampShare: payı güvenli aralığa çeker", () => {
  assert.equal(clampShare(0.001), 0.05);
  assert.equal(clampShare(90), 6);
  assert.equal(clampShare(1.234), 1.23);
  assert.equal(clampShare("2,5"), null);
  assert.equal(clampShare(NaN), null);
});

test("JUDGE_MAX_ANSWER: arayüzdeki input sınırıyla aynı", () => {
  assert.equal(JUDGE_MAX_ANSWER, 40);
});
