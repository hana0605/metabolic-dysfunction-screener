/*
 * 화면 로직. 계산은 logic.js(HMR), 모델 값은 model_data.js(HMR_DATA)에서 온다.
 * 보안: 사용자 입력은 textContent로만 화면에 넣는다(innerHTML 사용 안 함). 네트워크 요청 없음.
 * 위치·너비는 element.style(CSSOM)로만 지정한다 — CSP의 style-src 'self'와 충돌하지 않는다.
 */
(function () {
  "use strict";
  const D = window.HMR_DATA, H = window.HMR;
  const $ = id => document.getElementById(id);

  // ── DOM 도우미: 문자열을 HTML로 해석하지 않는다 ─────────────────
  function el(tag, attrs, ...kids) {
    const n = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "text") n.textContent = v;
      else n.setAttribute(k, v);
    }
    for (const kid of kids.flat()) {
      if (kid === null || kid === undefined || kid === false) continue;
      n.appendChild(typeof kid === "string" || typeof kid === "number" ? document.createTextNode(String(kid)) : kid);
    }
    return n;
  }
  const pct = (v, d = 0) => `${(v * 100).toFixed(d)}%`;
  const fmt = (v, d = 3) => (typeof v === "number" && Number.isFinite(v)) ? v.toFixed(d) : "-";
  const isNum = v => typeof v === "number" && Number.isFinite(v);

  const FOLLOW_UP = {
    waist_risk: "BMI가 정상이어도 복부(내장)지방이 많을 수 있습니다. 생활습관 상담을 권합니다.",
    bp_risk: "다른 날 반복 측정(가정혈압 포함)으로 확인이 필요할 수 있습니다.",
    glucose_risk: "당화혈색소(HbA1c) 등 추가 평가가 필요할 수 있습니다.",
    tg_risk: "공복 상태 재검과 음주·식습관 점검이 도움이 될 수 있습니다.",
    hdl_risk: "신체활동·금연 등과 관련이 있어 상담을 권합니다.",
  };
  const FACTOR_VAR = { waist_risk: "waist", bp_risk: "sbp", glucose_risk: "glucose", tg_risk: "tg", hdl_risk: "hdl" };
  const SHEET_CLASS = { "정상A": "g-A", "정상": "g-ok", "정상B": "g-B", "질환의심": "g-bad", "복부비만": "g-bad", "유질환(약)": "g-med", "-": "g-na" };

  // ── 입력 읽기 ───────────────────────────────────────────────
  function num(id) {
    const raw = $(id).value.trim();
    if (raw === "") return null;
    const v = Number(raw);
    return Number.isFinite(v) ? v : null;
  }
  function radio(name) { return document.querySelector(`input[name="${name}"]:checked`).value; }
  // 수면: 학습 자료(2022–23년)와 같은 문항 — 주중·주말 하루 평균 수면시간(시간)
  function readSleep() {
    const ok = v => v !== null && v >= 1 && v <= 16 ? v : null;
    return H.weeklySleep(ok(num("sleep-wd")), ok(num("sleep-we")));
  }

  function readInputs() {
    const age = Math.min(Math.max(num("age") ?? 32, 19), 100);
    const height = num("height"), weight = num("weight");
    const bmi = height && weight ? weight / (height / 100) ** 2 : NaN;
    return {
      name: $("name").value.trim().slice(0, 40), age, sexFemale: radio("sex") === "F", height, weight, bmi,
      smoking: radio("smoking"), alcohol: Number($("alcohol").value), pa: $("pa").checked,
      fhHtn: $("fh-htn").checked, fhDm: $("fh-dm").checked, fhLipid: $("fh-lipid").checked,
      breakfast: Number($("breakfast").value), eatout: Number($("eatout").value), sleepHr: readSleep(),
      waist: num("waist"), sbp: num("sbp"), dbp: num("dbp"), glucose: num("glucose"), tg: num("tg"), hdl: num("hdl"),
      onHtn: $("on-htn").checked, onDm: $("on-dm").checked, onLipid: $("on-lipid").checked,
    };
  }

  // ── ① 검진 결과 분석: 계산 ────────────────────────────────────
  function analyzePost(inp) {
    const post = H.evaluateSingle(D, inp);
    const anyEntered = post.nMissing < 5 || inp.onHtn || inp.onDm || inp.onLipid;
    for (const it of post.items) {
      const v = FACTOR_VAR[it.factor];
      it.peer = H.peerText(v, H.peerPercentile(D, inp.sexFemale, inp.age, v, inp[v]));
    }
    post.entered = anyEntered;
    if (!anyEntered) return post;
    const scope = Number.isFinite(inp.bmi) && H.inScope(D, inp.bmi) && H.inAgeRange(D, inp.age);
    const flagged = post.items.filter(i => i.status === "위험");
    const names = flagged.map(i => i.label).join(", ");
    const prefix = scope ? "BMI가 정상이지만 " : "";
    let headline, summary;
    if (post.mets) {
      headline = "대사증후군 기준에 해당합니다";
      summary = `${prefix}위험요인 ${post.riskCount}개(${names})로 대사증후군 기준(3개 이상)에 해당합니다. 의료진 상담을 권합니다.`;
    } else if (post.hidden && post.consultGap) {
      headline = "숨은 대사위험군입니다";
      summary = `${prefix}위험요인 2개(${names})가 있습니다. 혈압·혈당이 '질환의심' 수준이 아니어서 공단의 우선 상담 대상에서는 빠질 수 있으니, 해당 항목의 추가 평가와 생활습관 상담을 권합니다.`;
    } else if (post.hidden) {
      headline = "숨은 대사위험군입니다";
      summary = `${prefix}위험요인 2개(${names})가 있습니다. 해당 항목의 추가 평가를 권합니다.`;
    } else if (flagged.length) {
      headline = "위험요인이 1개 있습니다";
      summary = `${names} 항목이 대사증후군 기준을 넘었습니다. 다음 검진에서 추적 관찰하세요.`;
    } else if (post.lipidMissing) {
      // 안전: 지질을 재지 않았으면 '위험요인 없음'으로 단정하지 않는다
      headline = "측정된 항목에서는 위험요인이 없습니다";
      summary = "입력한 항목은 모두 대사증후군 기준 안쪽입니다.";
    } else {
      headline = "위험요인이 없습니다";
      summary = "입력한 항목에서는 대사위험요인이 확인되지 않았습니다.";
    }
    if (post.lipidMissing) summary += " 다만 HDL·중성지방은 측정되지 않았으니 아래 추정 결과를 함께 확인하세요.";
    else if (!post.complete) summary += ` 미입력 항목이 ${post.nMissing}개 있어 실제 개수는 더 많을 수 있습니다.`;
    Object.assign(post, { headline, summary, flagged, scope });

    post.lipidEst = null;
    post.threeKnown = [inp.waist, inp.sbp, inp.dbp, inp.glucose].every(v => v !== null);
    if (post.lipidMissing && post.threeKnown && scope) {
      post.lipidEst = H.predictLipid(D, inp, inp.waist, inp.sbp, inp.dbp, inp.glucose, post.count3);
    }
    return post;
  }

  // ── 판정 눈금: 결과지 구간 + 대사증후군 기준선 + 내 수치 ────────────
  // higherWorse=false(HDL)는 낮을수록 위험. 빗금 = 결과지는 정상B인데 대사증후군 기준을 넘는 구간.
  function trackSpec(name, inp) {
    const R = D.rules, sex = inp.sexFemale ? "F" : "M";
    if (name === "waist") {
      const cut = R.criteria.waist[sex];
      return { min: 60, max: 110, cut, higherWorse: true, value: inp.waist,
               bands: [[60, cut, "a"], [cut, 110, "c"]] };
    }
    if (name === "hdl") {
      const [aLo, bLo] = R.checkup.hdl;                      // [60, 40]
      return { min: 20, max: 90, cut: R.criteria.hdl[sex], higherWorse: false, value: inp.hdl,
               bands: [[20, bLo, "c"], [bLo, aLo, "b"], [aLo, 90, "a"]] };
    }
    const dom = { sbp: [90, 170], dbp: [50, 110], glucose: [70, 140], tg: [40, 300] }[name];
    const [b1, b2] = R.checkup[name];
    return { min: dom[0], max: dom[1], cut: R.criteria[name], higherWorse: true, value: inp[name],
             bands: [[dom[0], b1, "a"], [b1, b2, "b"], [b2, dom[1], "c"]] };
  }

  function drawTrack(spec, sub) {
    const span = spec.max - spec.min;
    const pos = v => `${Math.min(Math.max((v - spec.min) / span, 0), 1) * 100}%`;
    const place = (node, lo, hi) => { node.style.left = pos(lo); node.style.width = `calc(${pos(hi)} - ${pos(lo)})`; return node; };
    const track = el("div", { class: "track" });
    spec.bands.forEach(([lo, hi, cls], i) => track.appendChild(place(el("div", { class: `band ${cls}${i === spec.bands.length - 1 ? " last" : ""}` }), lo, hi)));
    const b = spec.bands.find(x => x[2] === "b");
    if (b) {
      const [lo, hi] = spec.higherWorse ? [Math.max(spec.cut, b[0]), b[1]] : [b[0], Math.min(spec.cut, b[1])];
      if (hi > lo) track.appendChild(place(el("div", { class: "hatchzone" }), lo, hi));
    }
    const cut = el("div", { class: "cut", title: `대사증후군 기준 ${spec.cut}` });
    cut.style.left = pos(spec.cut);
    track.appendChild(cut);
    const has = isNum(spec.value);
    if (has) {
      const hit = spec.higherWorse ? spec.value >= spec.cut : spec.value < spec.cut;
      const dot = el("div", { class: "dot" + (hit ? " hit" : ""), title: String(spec.value) });
      dot.style.left = pos(spec.value);
      track.appendChild(dot);
    }
    const marks = [...new Set([...spec.bands.slice(1).map(x => x[0]), spec.cut])].sort((a, c) => a - c);
    const ticks = el("div", { class: "ticks" }, marks.map(m => {
      const t = el("span", { class: m === spec.cut ? "cut-t" : null, text: String(m) });
      t.style.left = pos(m);
      return t;
    }));
    return el("div", { class: "track-wrap" + (has ? "" : " na") }, sub ? el("div", { class: "track-sub", text: sub }) : null, track, ticks);
  }

  function valueBlock(it, inp) {
    const show = (v, unit) => el("div", { class: "item-val" }, String(v), el("small", { text: unit }));
    if (it.factor === "bp_risk") {
      if (isNum(inp.sbp) || isNum(inp.dbp)) return show(`${isNum(inp.sbp) ? inp.sbp : "-"}/${isNum(inp.dbp) ? inp.dbp : "-"}`, "mmHg");
    } else {
      const v = inp[FACTOR_VAR[it.factor]];
      if (isNum(v)) return show(it.factor === "waist_risk" ? v.toFixed(1) : v, it.factor === "waist_risk" ? "cm" : "mg/dL");
    }
    return el("div", { class: "item-val na", text: it.status === "위험" ? "약 복용" : "미입력" });
  }

  function scaleRow(it, inp) {
    const tracks = it.factor === "bp_risk"
      ? el("div", { class: "track-stack" }, drawTrack(trackSpec("sbp", inp), "수축기"), drawTrack(trackSpec("dbp", inp), "이완기"))
      : drawTrack(trackSpec(FACTOR_VAR[it.factor], inp));
    const metsTxt = it.status === "위험" ? "대사증후군 기준 충족" : it.status === "정상" ? "기준 미충족" : "미입력";
    const metsCls = it.status === "위험" ? "hit" : it.status === "정상" ? "no" : "na";
    return el("div", { class: "scale-row" + (it.masked ? " masked" : "") },
      el("div", {}, el("div", { class: "item-name", text: it.label }), valueBlock(it, inp)),
      tracks,
      el("div", { class: "judge" },
        it.sheet && it.sheet !== "-" ? el("span", { class: `sheet ${SHEET_CLASS[it.sheet] || ""}`, text: it.sheet }) : null,
        el("span", { class: `mets ${metsCls}`, text: metsTxt }),
        el("span", { class: "crit", text: `기준: ${it.criterion}` })),
      el("div", { class: "peer", text: it.peer && it.peer !== "-" ? it.peer : "–" }));
  }

  function legend(inp) {
    return el("div", { class: "legend" },
      el("span", {}, el("i", { class: "a" }), "정상A"),
      el("span", {}, el("i", { class: "b" }), "정상B(경계)"),
      el("span", {}, el("i", { class: "c" }), "질환의심"),
      el("span", {}, el("i", { class: "h" }), "결과지는 정상B, 대사증후군 기준은 넘는 구간"),
      el("span", {}, el("i", { class: "line" }), "대사증후군 기준선"));
  }

  // ── ① 검진 결과 분석: 그리기 ──────────────────────────────────
  function renderPost(inp, post) {
    const out = $("post-out");
    out.replaceChildren();

    if (!post.entered) {
      out.appendChild(el("div", { class: "empty" },
        el("h2", { text: "왼쪽에 검진 수치를 입력하세요" }),
        el("p", { text: "결과지의 허리둘레·혈압·공복혈당·중성지방·HDL을 넣으면, 항목마다 결과지 판정과 대사증후군 기준을 함께 보여 줍니다." })));
    } else {
      const pips = el("div", { class: "pips", "aria-hidden": "true" },
        post.items.map(it => el("span", { class: "pip" + (it.status === "위험" ? " on" : it.status === "미입력" ? " na" : "") })));
      const tallyTxt = el("div", { class: "tally-num" }, el("b", { text: String(post.riskCount) }), `/ 5 충족`,
        post.nMissing ? el("div", { text: `미입력 ${post.nMissing}개` }) : null);
      const chips = [];
      if (post.nMasked) chips.push(el("span", { class: "chip masked", text: `결과지 '정상B' 속 가려진 위험 ${post.nMasked}개` }));
      if (post.hidden && post.consultGap) chips.push(el("span", { class: "chip gap", text: "공단 상담 우선기준 밖" }));
      out.appendChild(el("div", { class: "verdict" + (post.hidden ? " risk" : ""), role: "status" },
        el("div", { class: "tally" }, pips, tallyTxt),
        el("h2", { text: post.headline }),
        el("p", { text: post.summary }),
        chips.length ? el("div", { class: "chips" }, chips) : null));
    }

    out.appendChild(el("div", { class: "section-head" }, el("h3", { text: "항목별 판정" }), legend(inp)));
    out.appendChild(el("div", { class: "scale-table" },
      el("div", { class: "scale-row cols" }, el("span", { text: "항목과 내 수치" }), el("span", { text: "결과지 판정 구간에서 내 위치" }),
        el("span", { text: "판정" }), el("span", { class: "peer", text: "또래 중 위치" })),
      post.items.map(it => scaleRow(it, inp))));
    out.appendChild(el("p", { class: "caption", text: "결과지 판정은 국가건강검진 검사항목별 판정기준, 대사증후군 기준은 수정 NCEP-ATP III와 한국인 복부비만 기준입니다. 허리둘레는 결과지에서 정상·복부비만 두 단계로만 판정합니다. 또래는 같은 성별·연령대의 정상 BMI 한국 성인(KNHANES 가중)이며, 혈압은 수축기 기준입니다." }));

    if (!post.entered) return;

    if (post.flagged.length) {
      const sec = el("div", { class: "sub-section" }, el("h3", { text: "추가로 확인할 항목" }),
        el("ul", { class: "follow" }, post.flagged.map(it => el("li", {}, el("b", { text: it.label }), el("span", { text: FOLLOW_UP[it.factor] })))));
      if (post.nMasked) sec.appendChild(el("p", { class: "aside-note", text: "'정상B(경계)'는 항목 하나만 보면 가벼워 보이지만, 경계 수치가 여러 개 모이면 대사증후군 기준을 충족할 수 있습니다. 건보공단의 적극적 상담은 혈압 140/90·혈당 126 이상을 우선합니다." }));
      out.appendChild(sec);
    }

    if (post.lipidMissing) out.appendChild(lipidSection(inp, post));
  }

  function meter(value, thr, hit) {
    const fill = el("div", { class: "fill" + (hit ? " hit" : "") });
    fill.style.width = `${Math.min(Math.max(value, 0), 1) * 100}%`;
    const m = el("div", { class: "meter" }, fill);
    if (thr !== null) { const t = el("div", { class: "thr" }); t.style.left = `${thr * 100}%`; m.appendChild(t); }
    return el("div", {}, m, el("div", { class: "meter-scale" }, el("span", { text: "0%" }), el("span", { text: "100%" })));
  }

  function lipidSection(inp, post) {
    const eligible = H.lipidEligibleByAge(D, inp.age, inp.sexFemale);
    const box = el("div", { class: "lipid" },
      el("p", { text: eligible
        ? "국가검진의 지질검사는 4년마다 시행됩니다. 올해 결과지의 위험요인 개수는 5개 중 3개만 보고 센 값일 수 있습니다."
        : `${inp.sexFemale ? "여성 40세" : "남성 24세"} 미만은 국가건강검진에서 지질검사(HDL·중성지방)를 하지 않습니다. 위의 위험요인 개수는 5개 중 3개만 보고 센 값입니다.` }));
    if (!post.threeKnown) {
      box.appendChild(el("p", { class: "caption", text: "허리둘레·수축기/이완기 혈압·공복혈당을 모두 입력하면 지질 위험을 추정합니다." }));
    } else if (!post.scope) {
      const [a0, a1] = D.rules.age_range;
      box.appendChild(el("p", { class: "caption", text: `지질 위험 추정 모델은 ${a0}–${a1}세 정상 BMI(18.5–22.9) 성인으로 학습되어 이 나이·BMI에는 적용하지 않습니다.` }));
    } else {
      const e = post.lipidEst, hit5 = post.count3 >= 2 || e.flag;
      box.appendChild(el("div", { class: "gauges" },
        el("div", {}, el("div", { class: "gauge-k", text: "숨은 대사위험군일 확률" }),
          el("div", { class: "gauge-v" + (hit5 ? " hit" : ""), text: pct(e.p5) }),
          meter(e.p5, e.threshold, hit5),
          el("div", { class: "meter-note", text: `파란 선: 선별 기준 ${pct(e.threshold)}` })),
        el("div", {}, el("div", { class: "gauge-k", text: "저HDL·고중성지방 중 1개 이상일 확률" }),
          el("div", { class: "gauge-v", text: pct(e.pAny) }),
          meter(e.pAny, null, false))));
      let cls, head, msg;
      if (post.count3 >= 2) {
        cls = "risk"; head = "지질검사로 전체 상태를 확인하세요";
        msg = "측정된 3개 항목만으로 이미 위험요인이 2개 이상입니다.";
      } else if (e.flag) {
        cls = "risk"; head = "지질검사(HDL·중성지방)를 권합니다";
        msg = `측정된 항목만 보면 위험요인 ${post.count3}개지만, 지질까지 포함하면 숨은 대사위험군일 가능성이 선별 기준 ${pct(e.threshold)}을 넘습니다.`;
      } else {
        // 안전: 검사를 권하지 않는다는 것이 '지질 정상'이라는 뜻은 아니다
        cls = "neutral"; head = "지질은 아직 판단할 수 없습니다";
        msg = `추정 확률은 선별 기준 ${pct(e.threshold)}보다 낮지만, HDL·중성지방은 측정된 적이 없어 정상이라고 볼 수 없습니다. 가족력이 있거나 의료진이 권하면 검사를 받으세요.`;
      }
      box.appendChild(el("div", { class: `call ${cls}` }, el("b", { text: head }), msg));
      box.appendChild(el("p", { class: "caption", text: "KNHANES 2022–23년 자료로 학습한 지질 위험 추정 모델(Model L, 로지스틱 회귀)입니다. 진단이 아니라 검사가 필요한지 판단을 돕는 용도입니다." }));
    }
    return el("div", { class: "sub-section" }, el("h3", { text: "측정되지 않은 HDL·중성지방" }), box);
  }

  // ── 검사 전 선별 (앱의 중심 기능, Model A) ────────────────────
  function describeValue(f, v) {
    if (f === "age") return `${v.toFixed(0)}세`;
    if (f === "bmi") return v.toFixed(1);
    if (f === "waist") return `${v}cm`;
    if (f === "sex_female") return v === 1 ? "여성" : "남성";
    if (f === "alc_freq_ord") return D.labels.alcohol[v];
    if (f === "eatout_ord") return D.labels.eatout[v];
    return v === 1 ? "예" : "아니오";
  }

  const LEVEL_TEXT = [
    { title: "대사이상 가능성 낮음",
      body: "지금 입력한 정보로는 대사이상 가능성이 낮은 편입니다. 다만 낮음 단계에서도 일부는 대사이상이 있으니, 정기 건강검진은 그대로 받으세요.",
      steps: ["정기 건강검진에서 혈압·공복혈당 결과를 확인하세요.", "허리둘레가 늘거나 생활습관이 바뀌면 다시 확인해 보세요."] },
    { title: "대사이상 가능성 주의",
      body: "혈당·지질이 포함된 공복 혈액검사를 권합니다. 체중이 정상이어도 혈압·혈당·중성지방·HDL 중 일부가 기준을 넘을 수 있습니다.",
      steps: ["다음 건강검진에서 공복혈당·중성지방·HDL 결과를 꼭 확인하세요.", "국가검진에서 지질검사 대상이 아니면(여성 40세 미만 등) 보건소 대사증후군 검사를 이용할 수 있습니다.", "아래 '주요 위험요인' 중 바꿀 수 있는 항목을 상담 때 함께 이야기하세요."] },
    { title: "대사이상 가능성 높음",
      body: "가까운 시일 안에 공복 혈액검사(혈당·지질)와 혈압 측정을 받고 의료진과 상담하세요.",
      steps: ["공복 혈액검사(혈당·중성지방·HDL)와 혈압 측정을 받으세요.", "결과를 가지고 의료진과 생활습관 상담을 하세요.", "보건소 대사증후군 관리사업에서 무료 검사와 상담을 받을 수 있습니다."] },
  ];

  function analyzePre(inp) {
    const [a0, a1] = D.rules.age_range;
    if (!Number.isFinite(inp.bmi)) return { reason: "키와 체중을 입력하세요", detail: "BMI가 있어야 선별할 수 있습니다." };
    if (!H.inAgeRange(D, inp.age)) return { reason: `${a0}–${a1}세에만 적용합니다`, detail: `이 모델은 ${a0}–${a1}세 자료로 만들어 ${inp.age}세에는 쓰지 않습니다. '검진 결과 해석'은 나이와 관계없이 쓸 수 있습니다.` };
    if (!H.inScope(D, inp.bmi)) return { reason: "정상 BMI(18.5–22.9)에만 적용합니다", detail: `이 모델은 정상체중 성인으로 학습되어 BMI ${inp.bmi.toFixed(1)}에는 쓰지 않습니다. '검진 결과 해석'은 그대로 쓸 수 있습니다.` };
    if (!isNum(inp.sleepHr)) return { reason: "수면시간을 입력하세요", detail: "주중 하루 평균 수면시간(1–16시간)을 넣으면 결과가 나타납니다." };
    if (!isNum(inp.waist)) return { reason: "허리둘레를 입력하세요", detail: "왼쪽 기본 정보의 허리둘레(배꼽 높이, 줄자)를 넣으면 결과가 나타납니다. 허리둘레는 이 선별에서 가장 중요한 정보입니다." };
    const prob = H.predictA(D, inp), m = D.model_a;
    const contrib = H.explainA(D, inp).map(r => Object.assign(r, {
      valueTxt: r.feature.startsWith("sleep_") ? `하루 평균 ${inp.sleepHr.toFixed(1)}시간` : describeValue(r.feature, r.value) }));
    return { prob, level: H.riskLevel(D, prob), threshold: m.threshold, base: m.train_prevalence, flag: prob >= m.threshold, contrib };
  }

  function renderPre(inp, pre) {
    const out = $("pre-out");
    out.replaceChildren();
    if (pre.reason) {
      out.appendChild(el("div", { class: "empty" }, el("h2", { text: pre.reason }), el("p", { text: pre.detail })));
      out.appendChild(el("p", { class: "def-note", text: "이 선별은 혈액검사 없이 나이·성별·BMI·허리둘레·생활습관·수면·가족력·식습관으로 대사이상 가능성을 낮음·주의·높음으로 알려 줍니다. 대사이상은 혈압·공복혈당·중성지방·HDL 네 가지 중 두 가지 이상이 기준을 넘는 상태를 말합니다." }));
      return;
    }
    const L = pre.level, T = LEVEL_TEXT[L], lv = D.model_a.levels;
    const test = lv.test;
    out.appendChild(el("div", { class: "level-head", role: "status" },
      el("div", { class: "level-track", "aria-hidden": "true" }, lv.labels.map((name, i) =>
        el("div", { class: `level-step l${i}` + (i === L ? " on" : "") }, name,
          el("small", { text: `실제 대사이상 ${test[i]["단계 내 대사이상 비율(%)"]}%` })))),
      el("h2", { class: `level-title l${L}`, text: T.title }),
      el("p", { text: T.body }),
      el("div", { class: "level-meta" }, "추정 확률 ", el("b", { text: pct(pre.prob) }), `, 학습 집단 평균 ${pct(pre.base)}`)));

    out.appendChild(el("p", { class: "def-note", text: "대사이상은 혈압(130/85 이상)·공복혈당(100 이상)·중성지방(150 이상)·HDL(남 40, 여 50 미만) 네 가지 중 두 가지 이상이 기준을 넘는 상태입니다. 혈액검사 없이 추정한 결과이며 진단이 아닙니다." }));

    const tbl = el("table", { class: "level-table" },
      el("thead", {}, el("tr", {}, el("th", { text: "단계" }), el("th", { class: "num", text: "해당하는 사람" }),
        el("th", { class: "num", text: "그중 실제 대사이상" }), el("th", { class: "num", text: "전체 대사이상 중 차지" }))),
      el("tbody", {}, test.map((r, i) => el("tr", { class: i === L ? "on" : null },
        el("td", { text: r["단계"] }), el("td", { class: "num", text: `${r["비율(%)"]}%` }),
        el("td", { class: "num", text: `${r["단계 내 대사이상 비율(%)"]}%` }), el("td", { class: "num", text: `${r["전체 대사이상 중 비율(%)"]}%` })))));
    const n = test.reduce((a, r) => a + r.n, 0);
    out.appendChild(el("div", { class: "sub-section" }, el("h3", { text: "각 단계는 실제로 어땠나" }), tbl,
      el("p", { class: "caption", text: `학습에 쓰지 않은 2024년 국민건강영양조사 정상체중 성인 ${n}명에 적용한 결과입니다. 단계 기준은 2022–23년 자료에서 정했습니다(주의: 대사이상의 ${pct(D.rules.target_sensitivity)}를 찾는 기준, 높음: 대사이상이 없는 사람의 90%를 제외하는 기준).` })));

    out.appendChild(el("div", { class: "sub-section" }, el("h3", { text: "권장 후속조치" }),
      el("ul", { class: "next-steps" }, T.steps.map(t => el("li", { text: t })))));

    // 확률을 올린 정보만 '주요 위험요인'으로 보여 준다. 통계적으로 의미 없는 작은 음(-)의 계수
    // (예: 이 자료에서 가족력의 오즈비 ≈ 1)가 '위험을 낮춘다'로 읽히는 것을 막기 위해서다.
    const ups = pre.contrib.filter(r => r.shap >= 0.01).slice(0, 6);
    const sec = el("div", { class: "sub-section" }, el("h3", { text: "주요 위험요인" }));
    if (!ups.length) {
      sec.appendChild(el("p", { class: "caption", text: "같은 나이·성별의 평균보다 확률을 뚜렷하게 올린 정보는 없습니다." }));
    } else {
      const maxV = Math.max(...ups.map(r => r.shap));
      const rows = el("div", { class: "contrib up-only" });
      for (const r of ups) {
        const bar = el("div", { class: "cbar up" });
        bar.style.left = "0%";
        bar.style.width = `${r.shap / maxV * 100}%`;
        rows.appendChild(el("div", { class: "contrib-row" },
          el("span", {}, r.label, el("span", { class: "val", text: r.valueTxt })),
          el("div", { class: "ctrack" }, bar), el("span")));
      }
      sec.appendChild(rows);
    }
    sec.appendChild(el("p", { class: "caption", text: "평균적인 사람과 비교해 이 사람의 추정 확률을 올린 정보를 큰 순서로 보여 줍니다. 원인을 뜻하지는 않으며, 흡연·음주·식습관·허리둘레처럼 바꿀 수 있는 항목은 상담 때 참고하세요." }));
    out.appendChild(sec);
  }

  // ── ③ 연구 근거 (정적 집계) ──────────────────────────────────
  // 숫자만 있는 열은 오른쪽 정렬하고 줄바꿈하지 않는다(가독성)
  const NUMERIC = /^[-+<>]?[\d.,]+(%| \/ [\d.,]+)?$|^[\d.]+[–-][\d.]+$|^[\d.]+ \([\d.]+–[\d.]+\)$/;
  function tableFrom(rows, cols) {
    cols = cols || Object.keys(rows[0] || {});
    const txt = (r, c) => r[c] === null || r[c] === undefined ? "-" : String(r[c]);
    const numCol = cols.map(c => rows.every(r => NUMERIC.test(txt(r, c)) || txt(r, c) === "-"));
    return el("div", { class: "table-wrap" }, el("table", {},
      el("thead", {}, el("tr", {}, cols.map((c, i) => el("th", { class: numCol[i] ? "num" : null, text: c })))),
      el("tbody", {}, rows.map(r => el("tr", {}, cols.map((c, i) => el("td", { class: numCol[i] ? "num" : null, text: txt(r, c) })))))));
  }
  function resSection(title, desc, ...body) {
    return el("section", { class: "res-sec" }, el("h3", { text: title }), desc ? el("p", { class: "desc", text: desc }) : null, ...body);
  }

  function renderResearch() {
    const R = D.research, out = $("res-out");
    if (D.meta.synthetic) out.appendChild(el("div", { class: "notice warn", text: "아래 수치는 합성 데이터 결과입니다. 실제 KNHANES로 다시 학습한 뒤 사용하세요." }));
    const all = R.measurement_gap.find(r => r["집단"] === "전체") || {};
    const cg = R.consult_gap[1] || {};
    out.appendChild(el("p", { class: "lede", text: `국민건강영양조사 제9기(2022–2024)에서 아직 진단받지 않은 정상체중 성인 ${D.rules.age_range[0]}–${D.rules.age_range[1]}세 ${(Object.values(R.flow).slice(-1)[0] || 0).toLocaleString("ko-KR")}명을 분석한 결과입니다. 비율은 한국 성인 전체로 환산한 값입니다.` }));
    out.appendChild(el("div", { class: "keyfigs" },
      el("div", { class: "keyfig" }, el("div", { class: "v", text: `${all["위험요인≥2 (5개 기준, %)"]}%` }), el("div", { class: "k", text: "정상체중 성인 중 대사증후군 위험요인 2개 이상" })),
      el("div", { class: "keyfig" }, el("div", { class: "v", text: `${all["위험군 중 놓치는 비율 (%)"]}%` }), el("div", { class: "k", text: "그중 지질검사 없이 놓치는 비율" }), el("div", { class: "ci", text: `95% 신뢰구간 ${all["위험군 중 놓치는 비율 95% CI"]}` })),
      el("div", { class: "keyfig" }, el("div", { class: "v", text: `${cg["가중 비율(%)"]}%` }), el("div", { class: "k", text: "그중 공단 상담 우선기준 미달" }), el("div", { class: "ci", text: `95% 신뢰구간 ${cg["95% CI"]}` }))));

    const lv = R.risk_levels, ma = R.model_a_table;
    if (lv && ma) {
      const lr = ma["Logistic Regression"], bl = ma["Baseline (age+sex LR)"];
      out.appendChild(resSection("검사 전 선별 (Model A): 혈액검사 없이 대사이상 가능성 추정",
        `정답은 혈압·공복혈당·중성지방·HDL 4개 중 2개 이상(허리둘레는 입력에 쓰므로 정답에서 제외). 2022–23년으로 학습하고 2024년으로 평가했습니다. AUROC ${fmt(lr.test_auroc)}로 나이·성별만 쓴 기준선(${fmt(bl.test_auroc)})보다 높습니다.`,
        tableFrom(lv.test.map(r => ({ "단계": r["단계"], "해당 인원": r.n, "해당 비율": `${r["비율(%)"]}%`,
          "단계 내 대사이상 비율": `${r["단계 내 대사이상 비율(%)"]}%`, "전체 대사이상 중 차지": `${r["전체 대사이상 중 비율(%)"]}%` }))),
        el("p", { class: "caption", text: `2024년 평가 자료. 주의 이상이면 혈액검사를 권하는 기준으로, 대사이상의 ${(lv.test[1]["전체 대사이상 중 비율(%)"] + lv.test[2]["전체 대사이상 중 비율(%)"]).toFixed(1)}%가 주의·높음 단계에 들어갑니다.` }),
        tableFrom(Object.entries(ma).map(([k, v]) => ({
          "모델": k, "AUROC": fmt(v.test_auroc), "가중 AUROC": fmt(v.test_auroc_weighted), "민감도": fmt(v.test_sensitivity),
          "특이도": fmt(v.test_specificity), "PPV": fmt(v.test_ppv), "Brier": fmt(v.test_brier), "보정 기울기": fmt(v.calibration_slope) })))));
    }
    out.appendChild(resSection("측정 공백: 지질검사가 없으면 위험군을 얼마나 놓치나",
      "지질검사가 없는 해(여성 40세 미만은 항상)에 허리둘레·혈압·혈당 3개만 보면 놓치는 위험군(대사증후군 위험요인 5개 중 2개 이상)의 비율입니다.", tableFrom(R.measurement_gap)));
    out.appendChild(resSection("개입 문턱: 위험군이어도 적극적 상담에서 빠지나",
      "위험군이지만 공단 상담 우선기준(혈압 140/90·혈당 126)에 못 미치는 비율입니다.", tableFrom(R.consult_gap)));
    out.appendChild(resSection("어떤 특성이 대사이상과 관련되나",
      "대사이상(4개 중 2개 이상)에 대한 복합표본 가중 로지스틱 회귀(층·집락 반영)의 오즈비입니다. 모든 변수를 함께 넣은 결과이며, 단면조사라 인과관계가 아닌 연관성입니다.",
      tableFrom(R.odds_ratios.map(r => ({ "변수": r["변수"], "오즈비 (95% CI)": `${r.OR.toFixed(2)} (${r.CI_low.toFixed(2)}–${r.CI_high.toFixed(2)})`, "p": r.p < 0.001 ? "<0.001" : r.p.toFixed(3) })))));

    const rc = R.reclassification;
    if (rc) {
      const yw = rc.young_women;
      out.appendChild(resSection("검진 결과 해석: 지질검사가 없을 때 놓친 위험군 찾기 (Model L, 보조 기능)",
        `2022–23년 자료로 학습하고 2024년 자료로 평가했습니다. 대상은 검진 결과상 위험요인이 0–1개인 ${rc.n_test_uncertain.toLocaleString("ko-KR")}명이고, 그중 실제 위험군은 ${rc.positives_test_uncertain}명입니다.`,
        tableFrom([
          { "지표": "AUROC (Model L)", "전체": fmt(rc.model_l_auroc), [yw.label]: fmt(yw.auroc) },
          { "지표": "AUROC (단순 규칙: 위험요인 1개면 검사)", "전체": fmt(rc.rule_count3_auroc), [yw.label]: "-" },
          { "지표": "민감도", "전체": pct(rc.model_l_sensitivity, 1), [yw.label]: pct(yw.sensitivity, 1) },
          { "지표": "특이도", "전체": pct(rc.model_l_specificity, 1), [yw.label]: pct(yw.specificity, 1) },
          { "지표": "양성예측도", "전체": pct(rc.model_l_ppv, 1), [yw.label]: pct(yw.ppv, 1) },
          { "지표": "음성예측도", "전체": pct(rc.model_l_npv, 1), [yw.label]: pct(yw.npv, 1) },
          { "지표": "검사 권고율", "전체": pct(rc.model_l_flagged_rate, 1), [yw.label]: pct(yw.flagged_rate, 1) },
          { "지표": "대상 / 실제 위험군", "전체": `${rc.n_test_uncertain} / ${rc.positives_test_uncertain}`, [yw.label]: `${yw.n} / ${yw.positives}` },
        ]),
        el("p", { class: "caption", text: `${yw.label}은 실제 위험군이 ${yw.positives}명뿐이라 성능을 확정할 수 없습니다.` })));
    }
    if (R.label_sensitivity) {
      out.appendChild(resSection("정답 정의를 바꿔도 결과가 같은가", null,
        tableFrom(Object.values(R.label_sensitivity).map(v => ({
          "정의": v.definition, "유병률": fmt(v.test_prevalence), "AUROC 기준선": fmt(v.auroc_baseline),
          "AUROC Model A": fmt(v.auroc_model_a), "허리둘레 입력": v.waist_in_input ? "사용" : "제외", "차이": (v.delta >= 0 ? "+" : "") + fmt(v.delta) })))));
    }
    const figs = {
      "forest_or.png": "대사이상과 관련된 요인의 오즈비",
      "learning_curve.png": "학습곡선: 학습 자료 양에 따른 2024년 성능",
      "roc_calibration_munw_nowaist.png": "Model A의 ROC 곡선과 보정 곡선",
      "decision_curve_munw_nowaist.png": "Model A 결정곡선",
      "shap_importance.png": "Model A 변수 중요도",
      "shap_importance_model_l.png": "Model L 변수 중요도",
    };
    const figSec = resSection("그림", null);
    for (const f of D.figures) {
      figSec.appendChild(el("img", { class: "res-fig", src: `assets/${f}`, alt: figs[f] || f, loading: "lazy" }));
      figSec.appendChild(el("p", { class: "fig-cap", text: figs[f] || f }));
    }
    out.appendChild(figSec);
    out.appendChild(resSection("대상자 선정 흐름", null,
      tableFrom(Object.entries(R.flow).map(([k, v]) => ({ "단계": k, "인원": v.toLocaleString("ko-KR") })))));
  }

  // ── 리포트 (HTML 문자열은 전부 이스케이프) ─────────────────────
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  function buildReport(inp, pre, post) {
    const now = new Date().toLocaleString("ko-KR");
    const p = [`<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>숨은 대사위험 선별 리포트</title>
<style>body{font-family:'Pretendard','Apple SD Gothic Neo','Malgun Gothic',sans-serif;max-width:760px;margin:40px auto;color:#17202c;line-height:1.6;padding:0 24px;font-size:15px}
h1{font-size:22px;margin:0 0 4px}h2{font-size:16px;border-bottom:1px solid #17202c;padding-bottom:6px;margin-top:32px}.muted{color:#6b7480;font-size:13px}
.big{font-size:30px;font-weight:700}table{border-collapse:collapse;width:100%;font-size:14px}td,th{border-bottom:1px solid #dde2e8;padding:8px 8px 8px 0;text-align:left}th{color:#6b7480;font-size:12.5px}
.risk{color:#b3321f;font-weight:700}.ok{color:#22704a}.box{background:#f4f6f8;border-radius:6px;padding:14px 16px;margin:12px 0}
.warn{background:#fdf3dc;border-radius:6px;padding:10px 14px;font-size:13px}.tag{background:#f2dfb2;border-radius:4px;padding:0 6px;font-size:11px}</style></head><body>
<h1>숨은 대사위험 선별 리포트</h1><div class="muted">${esc(inp.name || "이름 미입력")}, ${esc(inp.age)}세 ${inp.sexFemale ? "여성" : "남성"}, BMI ${esc(inp.bmi.toFixed(1))}. 생성 ${esc(now)}</div>`];
    if (D.meta.synthetic) p.push('<p class="warn">데모 모드: 합성 데이터로 학습한 모델의 결과입니다. 확률·백분위는 실제 의미가 없습니다.</p>');
    if (post && post.entered) {
      p.push(`<h2>검진 결과 기반 위험요인 평가</h2><div class="box"><div class="big">${post.riskCount} / 5</div><b>${esc(post.headline)}</b><br>${esc(post.summary)}</div>
<table><tr><th>항목</th><th>측정값</th><th>결과지 판정</th><th>대사증후군 기준</th><th>충족</th><th>또래 중 위치</th></tr>`);
      for (const it of post.items) {
        const st = it.status === "위험" ? '<span class="risk">충족</span>' : it.status === "정상" ? '<span class="ok">아님</span>' : "-";
        p.push(`<tr><td>${esc(it.label)}${it.masked ? ' <span class="tag">가려진 위험</span>' : ""}</td><td>${esc(it.value)}</td><td>${esc(it.sheet)}</td><td>${esc(it.criterion)}</td><td>${st}</td><td>${esc(it.peer)}</td></tr>`);
      }
      p.push("</table>");
      if (post.flagged.length) p.push("<h2>추가로 확인할 항목</h2><ul>" + post.flagged.map(it => `<li><b>${esc(it.label)}</b>: ${esc(FOLLOW_UP[it.factor])}</li>`).join("") + "</ul>");
      if (post.lipidEst) {
        const e = post.lipidEst;
        const call = post.count3 >= 2 || e.flag ? "지질검사를 권합니다" : "지질은 측정된 적이 없어 정상이라고 판단할 수 없습니다";
        p.push(`<div class="box"><b>HDL·중성지방 미측정: 추정 결과</b><br>숨은 대사위험군일 확률 ${pct(e.p5)} (선별 기준 ${pct(e.threshold)}), 지질 위험요인 1개 이상일 확률 ${pct(e.pAny)}.<br>${call}.</div>`);
      }
    }
    if (pre && !pre.reason) {
      const T = LEVEL_TEXT[pre.level];
      p.push(`<h2>검사 전 선별</h2><div class="box"><div class="big">${esc(D.model_a.levels.labels[pre.level])}</div><b>${esc(T.title)}</b><br>${esc(T.body)}<br><span class="muted">추정 확률 ${pct(pre.prob)} (학습 집단 평균 ${pct(pre.base)}). 대사이상 = 혈압·공복혈당·중성지방·HDL 중 2개 이상이 기준을 넘는 상태.</span></div>
<ul>${T.steps.map(t => `<li>${esc(t)}</li>`).join("")}</ul>
<table><tr><th>요인</th><th>입력값</th><th>영향</th></tr>`);
      for (const r of pre.contrib) {
        const a = r.shap > 0.005 ? "위험을 높임" : r.shap < -0.005 ? "위험을 낮춤" : "영향 작음";
        p.push(`<tr><td>${esc(r.label)}</td><td>${esc(r.valueTxt)}</td><td>${a}</td></tr>`);
      }
      p.push("</table>");
    }
    p.push(`<p class="muted" style="margin-top:32px">이 리포트는 건강검진 결과 해석을 돕는 보조 자료이며 의학적 진단을 대신하지 않습니다. 결과에 대한 판단과 추가 검사 여부는 의료진과 상의하세요.<br>
판정 기준: 수정 NCEP-ATP III, 대한비만학회 한국인 복부비만 기준(남 90cm, 여 85cm), 국가건강검진 검사항목별 판정기준. '가려진 위험'은 결과지에는 정상B(경계)로 표시되지만 대사증후군 기준을 충족하는 항목입니다.</p></body></html>`);
    return p.join("\n");
  }

  function download(html) {
    const blob = new Blob([html], { type: "text/html;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = el("a", { href: url, download: "metabolic_risk_report.html" });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── 전체 갱신 ───────────────────────────────────────────────
  let last = { inp: null, pre: null, post: null };
  function update() {
    const inp = readInputs();
    const ok = Number.isFinite(inp.bmi);
    $("bmi-val").textContent = ok ? `BMI ${inp.bmi.toFixed(1)}` : "BMI -";
    $("sleep-val").textContent = isNum(inp.sleepHr) ? `일주일 평균 하루 ${inp.sleepHr.toFixed(1)}시간 (주중 5일·주말 2일)` : "주중 수면시간을 입력하세요";
    $("bmi-cat").textContent = ok ? `${H.bmiCategory(D, inp.bmi)}${H.inScope(D, inp.bmi) ? "" : ", 선별 모델 적용 범위 밖"}` : "키와 체중을 입력하세요";
    const post = analyzePost(inp), pre = analyzePre(inp);
    renderPost(inp, post);
    renderPre(inp, pre);
    last = { inp, pre, post };
    $("download").disabled = !(ok && (!pre.reason || post.entered));
  }

  function selectTab(id) {
    for (const t of document.querySelectorAll('[role="tab"]')) {
      const on = t.id === id;
      t.setAttribute("aria-selected", String(on));
      $(t.getAttribute("aria-controls")).hidden = !on;
    }
  }

  function init() {
    if (!D || !H) { document.body.textContent = "모델 데이터를 불러오지 못했습니다. model_data.js와 logic.js가 같은 폴더에 있는지 확인하세요."; return; }
    D.labels.alcohol.forEach((lab, i) => $("alcohol").appendChild(el("option", { value: String(i), text: lab })));
    $("alcohol").value = "2";
    D.labels.breakfast.forEach((lab, i) => $("breakfast").appendChild(el("option", { value: String(i), text: lab })));
    D.labels.eatout.forEach((lab, i) => $("eatout").appendChild(el("option", { value: String(i), text: lab })));
    $("eatout").value = "2";
    $("demo-banner").hidden = !D.meta.synthetic;
    $("meta-line").textContent = `${D.meta.synthetic ? "합성 데이터 데모." : `KNHANES 제9기 ${D.rules.age_range[0]}–${D.rules.age_range[1]}세 정상체중 성인으로 학습.`} 모델 내보낸 날짜 ${D.meta.exported}.`;
    document.querySelectorAll("input, select").forEach(n => n.addEventListener("input", update));
    document.querySelectorAll('[role="tab"]').forEach(t => t.addEventListener("click", () => selectTab(t.id)));
    $("download").addEventListener("click", () => download(buildReport(last.inp, last.pre, last.post)));
    renderResearch();
    update();
  }
  init();
})();
