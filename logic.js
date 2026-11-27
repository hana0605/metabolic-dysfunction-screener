/*
 * 계산 로직 (화면과 분리). analysis/src/criteria.py, app 예측 코드와 같은 결과를 내도록 옮긴 것.
 * 브라우저에서는 window.HMR, Node(테스트)에서는 module.exports 로 쓴다.
 * 어떤 입력도 외부로 보내지 않는다 — 모든 계산은 이 파일 안에서 끝난다.
 */
(function (root) {
  "use strict";

  const ORDER = { "정상A": 0, "정상B": 1, "질환의심": 2 };

  function isNum(v) { return typeof v === "number" && Number.isFinite(v); }
  function f0(v) { return v.toFixed(0); }

  // ── 판정 기준 ─────────────────────────────────────────────
  function bmiCategory(D, bmi) {
    const [lo, hi] = D.rules.bmi_normal;
    if (bmi < lo) return "저체중";
    if (bmi < hi) return "정상체중";
    if (bmi < 25) return "비만 전단계(과체중)";
    return "비만";
  }

  function inScope(D, bmi) {
    const [lo, hi] = D.rules.bmi_normal;
    return bmi >= lo && bmi < hi;
  }

  /** 모델 적용 연령(학습 대상 30–64세) */
  function inAgeRange(D, age) {
    const r = D.rules.age_range || [0, 200];
    return age >= r[0] && age <= r[1];
  }

  function checkupGrade(D, item, value) {
    if (!isNum(value)) return null;
    const [a, b] = D.rules.checkup[item];
    if (item === "hdl") return value >= a ? "정상A" : value >= b ? "정상B" : "질환의심";
    return value < a ? "정상A" : value < b ? "정상B" : "질환의심";
  }

  function bpGrade(D, sbp, dbp) {
    if (!isNum(sbp) || !isNum(dbp)) return null;
    const s = checkupGrade(D, "sbp", sbp), d = checkupGrade(D, "dbp", dbp);
    return ORDER[s] >= ORDER[d] ? s : d;
  }

  function lipidEligibleByAge(D, age, sexFemale) {
    return age >= D.rules.lipid_age[sexFemale ? "F" : "M"];
  }

  const FACTOR_LABELS = {
    waist_risk: "복부비만(허리둘레)", bp_risk: "혈압", glucose_risk: "공복혈당",
    tg_risk: "중성지방", hdl_risk: "HDL 콜레스테롤",
  };

  /** 검진 수치 → 항목별 판정 (criteria.evaluate_single 과 동일) */
  function evaluateSingle(D, p) {
    const C = D.rules.criteria, sk = p.sexFemale ? "F" : "M";
    const items = [];
    const add = (factor, value, criterion, status) =>
      items.push({ factor, label: FACTOR_LABELS[factor], value, criterion, status });

    const wthr = C.waist[sk];
    if (!isNum(p.waist)) add("waist_risk", "-", `${f0(wthr)}cm 이상`, "미입력");
    else add("waist_risk", `${p.waist.toFixed(1)} cm`, `${f0(wthr)}cm 이상`, p.waist >= wthr ? "위험" : "정상");

    const bpTxt = `${f0(C.sbp)}/${f0(C.dbp)} mmHg 이상 또는 혈압약`;
    if (p.onHtn) add("bp_risk", "혈압약 복용 중" + (isNum(p.sbp) && isNum(p.dbp) ? ` (${f0(p.sbp)}/${f0(p.dbp)})` : ""), bpTxt, "위험");
    else if (!isNum(p.sbp) || !isNum(p.dbp)) add("bp_risk", "-", bpTxt, "미입력");
    else add("bp_risk", `${f0(p.sbp)}/${f0(p.dbp)} mmHg`, bpTxt, (p.sbp >= C.sbp || p.dbp >= C.dbp) ? "위험" : "정상");

    for (const [key, val, thr, med, medName] of [
      ["glucose_risk", p.glucose, C.glucose, p.onDm, "당뇨약"],
      ["tg_risk", p.tg, C.tg, p.onLipid, "이상지질혈증약"],
    ]) {
      const crit = `${f0(thr)} mg/dL 이상 또는 ${medName}`;
      if (med) add(key, `${medName} 복용 중`, crit, "위험");
      else if (!isNum(val)) add(key, "-", crit, "미입력");
      else add(key, `${f0(val)} mg/dL`, crit, val >= thr ? "위험" : "정상");
    }

    const hthr = C.hdl[sk], hcrit = `${f0(hthr)} mg/dL 미만 또는 이상지질혈증약`;
    if (p.onLipid) add("hdl_risk", "이상지질혈증약 복용 중", hcrit, "위험");
    else if (!isNum(p.hdl)) add("hdl_risk", "-", hcrit, "미입력");
    else add("hdl_risk", `${f0(p.hdl)} mg/dL`, hcrit, p.hdl < hthr ? "위험" : "정상");

    const sheet = {
      waist_risk: !isNum(p.waist) ? null : (p.waist >= wthr ? "복부비만" : "정상"),
      bp_risk: p.onHtn ? "유질환(약)" : bpGrade(D, p.sbp, p.dbp),
      glucose_risk: p.onDm ? "유질환(약)" : checkupGrade(D, "glucose", p.glucose),
      tg_risk: p.onLipid ? "유질환(약)" : checkupGrade(D, "tg", p.tg),
      hdl_risk: p.onLipid ? "유질환(약)" : checkupGrade(D, "hdl", p.hdl),
    };
    for (const it of items) {
      it.sheet = sheet[it.factor] || "-";
      it.masked = it.status === "위험" && it.sheet === "정상B";
    }

    const nRisk = items.filter(i => i.status === "위험").length;
    const nMissing = items.filter(i => i.status === "미입력").length;
    const sheetFlag = items.some(i => ["질환의심", "복부비만", "유질환(약)"].includes(i.sheet));
    const cp = D.rules.consult, pm = D.rules.primary_min;
    const priority = (isNum(p.sbp) && p.sbp >= cp.sbp) || (isNum(p.dbp) && p.dbp >= cp.dbp) ||
                     (isNum(p.glucose) && p.glucose >= cp.glucose);
    return {
      items, riskCount: nRisk, nMissing,
      hidden: nRisk >= pm, mets: nRisk >= D.rules.mets_min,
      nMasked: items.filter(i => i.masked).length,
      sheetFlag,
      consultGap: nRisk >= pm && !p.onHtn && !p.onDm && !priority,
      lipidMissing: !isNum(p.tg) && !isNum(p.hdl) && !p.onLipid,
      complete: nMissing === 0,
      count3: items.filter(i => ["waist_risk", "bp_risk", "glucose_risk"].includes(i.factor) && i.status === "위험").length,
    };
  }

  // ── 모델 (로지스틱 회귀: 표준화 → 선형결합 → 시그모이드) ──────────
  function standardize(m, x) { return x.map((v, i) => (v - m.mean[i]) / m.scale[i]); }
  function logistic(m, x) {
    const z = standardize(m, x);
    let s = m.intercept;
    for (let i = 0; i < z.length; i++) s += m.coef[i] * z[i];
    return 1 / (1 + Math.exp(-s));
  }

  /** 문진 입력 → 특성 dict (analysis/src/preprocess.py 파생변수와 같은 정의)
   *  breakfast: 0 주5~7회, 1 주3~4회, 2 주1~2회, 3 거의 안 함 → 2·3이면 아침 결식
   *  eatout: 0 거의 안 함 … 6 하루 2회 이상 */
  function baseFeatures(inp) {
    return {
      age: inp.age, sex_female: inp.sexFemale ? 1 : 0, bmi: inp.bmi,
      smk_past: inp.smoking === "과거 흡연" ? 1 : 0,
      smk_current_flag: inp.smoking === "현재 흡연" ? 1 : 0,
      alc_freq_ord: inp.alcohol, pa_aerobic: inp.pa ? 1 : 0,
      fh_htn: inp.fhHtn ? 1 : 0, fh_dm: inp.fhDm ? 1 : 0, fh_lipid: inp.fhLipid ? 1 : 0,
      breakfast_skip: inp.breakfast >= 2 ? 1 : 0, eatout_ord: inp.eatout,
      sleep_short: isNum(inp.sleepHr) ? (inp.sleepHr < D_SLEEP[0] ? 1 : 0) : null,
      sleep_long: isNum(inp.sleepHr) ? (inp.sleepHr >= D_SLEEP[1] ? 1 : 0) : null,
      waist: isNum(inp.waist) ? inp.waist : null,
    };
  }
  function vec(features, dict) { return features.map(f => dict[f]); }

  // 수면 기준(시간): 6시간 미만 = 짧음, 9시간 이상 = 김. model_data.js의 rules.sleep으로 덮어쓴다.
  let D_SLEEP = [6, 9];
  function setRules(D) { if (D && D.rules && D.rules.sleep) D_SLEEP = D.rules.sleep; }

  /** 주중 5일·주말 2일 가중 평균 (주말이 없으면 주중 값) */
  function weeklySleep(wd, we) {
    if (!isNum(wd)) return null;
    return (5 * wd + 2 * (isNum(we) ? we : wd)) / 7;
  }

  /** 검사 전 선별(Model A). 입력이 빠지면(예: 허리둘레) null */
  function predictA(D, inp) {
    setRules(D);
    const m = D.model_a, x = vec(m.features, baseFeatures(inp));
    if (x.some(v => !isNum(v))) return null;
    return logistic(m, x);
  }

  /** 확률 → 위험 단계 0 낮음, 1 주의, 2 높음 (학습자료에서 정한 두 기준) */
  function riskLevel(D, p) {
    const c = D.model_a.levels.cuts;
    return p >= c[1] ? 2 : p >= c[0] ? 1 : 0;
  }

  /** 개인별 기여도: 선형 SHAP = 계수 × (표준화 값 − 배경 평균) */
  function explainA(D, inp) {
    setRules(D);
    const m = D.model_a, x = vec(m.features, baseFeatures(inp)), z = standardize(m, x);
    return m.features.map((f, i) => ({
      feature: f, label: D.labels.features[f], value: x[i], shap: m.coef[i] * (z[i] - m.bg_mean_std[i]),
    })).sort((a, b) => Math.abs(b.shap) - Math.abs(a.shap));
  }

  function predictLipid(D, inp, waist, sbp, dbp, glucose, count3) {
    const m = D.model_l;
    const dict = Object.assign(baseFeatures(inp), { waist, sbp, dbp, glucose });
    const x = vec(m.features, dict);
    const pAny = logistic(m.any, x), pBoth = logistic(m.both, x);
    const p5 = count3 >= 2 ? 1 : count3 === 1 ? pAny : pBoth;
    return { pAny, pBoth, p5, threshold: m.threshold, flag: p5 >= m.threshold };
  }

  // ── 또래 백분위 (numpy.interp 와 동일한 규칙) ────────────────────
  function ageBand(D, age) {
    const e = D.age_bands.edges, l = D.age_bands.labels;
    for (let i = 0; i < l.length; i++) if (age >= e[i] && age < e[i + 1]) return l[i];
    return l[l.length - 1];
  }

  function interp(x, xp, fp, left, right) {
    const n = xp.length;
    if (x < xp[0]) return left;
    if (x > xp[n - 1]) return right;
    if (x === xp[n - 1]) return fp[n - 1];
    let j = -1;
    for (let i = 0; i < n; i++) { if (xp[i] <= x) j = i; else break; }
    const slope = (fp[j + 1] - fp[j]) / (xp[j + 1] - xp[j]);
    return fp[j] + slope * (x - xp[j]);
  }

  function peerPercentile(D, sexFemale, age, varName, value) {
    if (!isNum(value) || !D.reference) return null;
    const g = D.reference.groups[`${sexFemale ? 1 : 0}|${ageBand(D, age)}`];
    if (!g) return null;
    const qs = D.reference.quantiles.map(q => q * 100);
    const v = interp(value, g[varName], qs, 0.5, 99.5);
    return Math.min(Math.max(v, 0.5), 99.5);
  }

  function peerText(varName, pct) {
    if (pct === null) return "-";
    if (varName === "hdl") return pct <= 50 ? `하위 ${f0(Math.max(pct, 1))}%` : `상위 ${f0(Math.max(100 - pct, 1))}%`;
    return pct >= 50 ? `상위 ${f0(Math.max(100 - pct, 1))}%` : `하위 ${f0(Math.max(pct, 1))}%`;
  }

  const api = { bmiCategory, inScope, inAgeRange, riskLevel, weeklySleep, checkupGrade, bpGrade, lipidEligibleByAge, evaluateSingle,
                predictA, explainA, predictLipid, ageBand, interp, peerPercentile, peerText, baseFeatures };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.HMR = api;
})(typeof window !== "undefined" ? window : globalThis);
