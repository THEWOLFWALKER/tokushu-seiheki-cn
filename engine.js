// 特殊性癖度チェッカー 推測エンジン
// 考え方: 性癖ひとつひとつに「この人が持っている確率」を持たせ、回答のたびに更新する。
// 次の質問は「答えによって確率がいちばん大きく動きそうな質問」を選ぶ(アキネーター式の絞り込み)。
// 質問は3階層: L1=大分類 / L2=小分類 / L3=性癖そのもの(データの一文をそのまま質問にする)
const Engine = (() => {
  const MIN_Q = 25, MAX_Q = 30;   // 基本は約30問。確かめる価値のある質問がなくなれば25問以降は早めに終わる
  // 質問選びの調整値。HOT: これ以上の価値がある個別確認は最優先 / EXTEND_T: 20問を超えて続ける下限
  const HOT = 1.2, EXTEND_T = 0.8, L3_BOOST = 1.8, MOVE_W = 0.3, L2_PYES_CAP = 0.3, MISS_DECAY = 0.6, VERIFY_KEEP = 4;
  const NO_GAIN = { 1: 2.2, 2: 2.4, 3: 3.0 };
  const YES_L3 = 3.6, SIBLING = 0.12;

  const sig = x => 1 / (1 + Math.exp(-x));
  const logit = p => Math.log(p / (1 - p));
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

  const kinks = [];       // {id,name,r,s,cat,catLabel,sub,cross}
  const questions = {};   // id -> {id,level,text,y,n,links:[[kinkIndex,weight]],cat}
  const subCat = {};

  CATS.forEach(c => c.subs.forEach(s => { subCat[s.id] = c.id; }));
  CATS.forEach(c => c.subs.forEach(s => s.items.forEach((line, i) => {
    const [name, r, text, crossRaw] = line.split("|");
    const cross = {};
    if (crossRaw) crossRaw.split(",").forEach(p => { const [k, v] = p.split(":"); cross[k] = +v; });
    kinks.push({ id: s.id + i, name, r: +r, s: text, cat: c.id, catLabel: c.label, sub: s.id, cross });
  })));

  // レア度が高いほど「最初から持っている確率」は低い
  const prior = kinks.map(k => logit(0.32 * Math.exp(-k.r / 30)));
  // レアな性癖ほど特殊性癖度への影響が大きいので、優先して確かめる
  const importance = kinks.map(k => 0.45 + 1.3 * (k.r / 100) ** 2);

  CATS.forEach(c => {
    const links = [];
    kinks.forEach((k, i) => {
      if (k.cat === c.id) links.push([i, 1]);
      else {
        let w = 0;
        for (const s in k.cross) if (subCat[s] === c.id) w = Math.max(w, k.cross[s] * 0.5);
        if (w) links.push([i, w]);
      }
    });
    questions["L1:" + c.id] = { id: "L1:" + c.id, level: 1, text: c.q, y: c.y, n: NO_GAIN[1], links, cat: c.id };
    c.subs.forEach(s => {
      const l2 = [];
      kinks.forEach((k, i) => {
        if (k.sub === s.id) l2.push([i, 1]);
        else if (k.cross[s.id]) l2.push([i, k.cross[s.id]]);
      });
      questions["L2:" + s.id] = { id: "L2:" + s.id, level: 2, text: s.q, y: s.y, n: NO_GAIN[2], links: l2, cat: c.id, sub: s.id };
    });
  });
  kinks.forEach((k, i) => {
    // 個別の性癖への回答は、同じ小分類の仲間にも少しだけ波及する
    const links = [[i, 1]];
    kinks.forEach((o, j) => { if (j !== i && o.sub === k.sub) links.push([j, SIBLING]); });
    questions["L3:" + k.id] = { id: "L3:" + k.id, level: 3, text: k.s, y: YES_L3, n: NO_GAIN[3], links, cat: k.cat, sub: k.sub, kink: i };
  });
  const allQ = Object.values(questions);
  // マニアックな小分類(中身のレア度の中央値が60以上)。ここに「はい」が出たら、必ず中身まで確かめる
  const rareSub = {};
  CATS.forEach(c => c.subs.forEach(s => {
    const rs = kinks.filter(k => k.sub === s.id).map(k => k.r).sort((a, b) => a - b);
    rareSub[s.id] = rs[rs.length >> 1] >= 60;
  }));

  // qa: [[質問id, 回答値(1, .5, 0, -.5, -1)], ...] → 各性癖の対数オッズ
  function posterior(qa) {
    const L = prior.slice();
    const catA = {}, subA = {}, subNo = {}, subYes = {}, askedKink = new Set();
    for (const [qid, a] of qa) {
      const q = questions[qid];
      if (!q) continue;
      if (q.level === 1) catA[q.cat] = a;
      if (q.level === 2) subA[q.sub] = a;
      if (q.level === 3) {
        askedKink.add(q.kink);
        if (a > 0) subYes[q.sub] = 1;
        if (a < 0) subNo[q.sub] = (subNo[q.sub] || 0) - a;
      }
      if (!a) continue;
      const g = a > 0 ? q.y : q.n;
      for (const [i, w] of q.links) L[i] += a * g * w;
    }
    // 消去法その1: 「この分類は好き」と答えたのに、聞いた小分類がどれも違うなら、まだ聞いていない残りが怪しい。
    // 残りが1つだけなら、その小分類に「はい」と答えたのと同じ扱いにする
    for (const c of CATS) {
      const a = catA[c.id];
      if (!(a > 0)) continue;
      let no = 0, yes = 0;
      const rest = [];
      for (const s of c.subs) {
        const sa = subA[s.id];
        if (sa > 0 || subYes[s.id]) yes++;
        else if (sa < 0) no -= sa;
        else if (sa === undefined) rest.push(s);
      }
      if (yes || !no || !rest.length) continue;
      const share = (no / (c.subs.length - 1)) / rest.length;
      for (const s of rest) {
        const boost = a * s.y * Math.min(1, share);
        kinks.forEach((k, i) => { if (k.sub === s.id) L[i] += boost; });
        if (rest.length === 1) subA[s.id] = a;
      }
    }
    // 消去法その2: 小分類に「はい」と答えたなら、その中に少なくとも1つは当たりがあるはず。
    // 聞いたものが外れ続けたら、残りの候補を持ち上げる
    for (const sid in subA) {
      const a = subA[sid];
      if (!(a > 0) || subYes[sid]) continue;
      const rest = [];
      kinks.forEach((k, i) => { if (k.sub === sid && !askedKink.has(i)) rest.push(i); });
      for (let step = 0; step < 8; step++) {
        let sum = 0;
        for (const i of rest) sum += sig(L[i]);
        if (sum >= a) break;
        for (const i of rest) L[i] += 0.25;
      }
    }
    return L;
  }

  // 特殊性癖度に効くのは「持っていそう」と言える性癖だけ。確率0.4〜0.8を0〜1に引き伸ばして数える
  const held = p => clamp((p - 0.4) / 0.4, 0, 1);

  // その質問の価値: 答えによって「持っていそう」の判定がどれくらい動きそうか(レアな性癖ほど重く数える)
  function value(q, L, probeP) {
    // 個別の性癖の質問は、その性癖ひとつの見込みだけで評価する(仲間への波及は数えない)
    const links = q.level === 3 ? [q.links[0]] : q.links;
    let notAny = 1, up = 0, down = 0, mvY = 0, mvN = 0;
    for (const [i, w] of links) {
      const p = sig(L[i]), py = sig(L[i] + q.y * w), pn = sig(L[i] - q.n * w);
      notAny *= 1 - p * Math.min(1, w);
      up += importance[i] * (held(py) - held(p));
      down += importance[i] * (held(p) - held(pn));
      mvY += importance[i] * (py - p);
      mvN += importance[i] * (p - pn);
    }
    const pYes = probeP || clamp(1 - notAny, 0.05, q.level === 2 ? L2_PYES_CAP : 0.95);
    return (pYes * up + (1 - pYes) * down + MOVE_W * (pYes * mvY + (1 - pYes) * mvN)) * (q.level === 3 ? L3_BOOST : 1);
  }

  // マニアックな大分類(人外・変化・モノ)。ここに「はい」が出たら、中身を特定できるまで最優先で掘る
  const rareCat = {};
  CATS.forEach(c => { rareCat[c.id] = c.y >= 1.4; });
  const subsOf = {};
  CATS.forEach(c => { subsOf[c.id] = c.subs.map(s => s.id); });

  // limit: 何問まで聞くか。結果画面の「あと10問」で増やせる
  function next(qa, rnd = Math.random, limit = MAX_Q) {
    const n = qa.length;
    const LIMIT = limit;
    if (n >= LIMIT) return null;
    const asked = new Set(qa.map(x => x[0]));
    const L = posterior(qa);

    // これまでの回答を整理する
    const catA = {}, subA = {}, subHit = {}, miss = {}, l3n = {}, catHit = {}, probesIn = {};
    let lastL1 = null;
    for (const [qid, a] of qa) {
      const q = questions[qid];
      if (q.level === 1) { catA[q.cat] = a; lastL1 = q.cat; continue; }
      if (a > 0) catHit[q.cat] = Math.max(catHit[q.cat] || 0, q.level === 3 ? 1 : a);   // その大分類の中で出た、いちばん強い「はい」
      if (q.level === 2) { subA[q.sub] = a; probesIn[q.cat] = (probesIn[q.cat] || 0) + 1; }
      else {
        l3n[q.sub] = (l3n[q.sub] || 0) + 1;
        if (a > 0) subHit[q.sub] = 1; else if (a < 0) miss[q.sub] = (miss[q.sub] || 0) + 1;
      }
    }
    // 「好き」と答えた大分類で、聞いた小分類がすべて外れ、残りが1つだけなら、消去法でそこが当たり
    const probeP = {};
    for (const c of CATS) {
      if (!(catA[c.id] > 0) || catHit[c.id]) continue;
      const rest = subsOf[c.id].filter(s => subA[s] === undefined);
      if (rest.length === 1 && probesIn[c.id]) subA[rest[0]] = catA[c.id];
      else for (const s of rest) probeP["L2:" + s] = clamp(1 / rest.length + 0.1, 0.2, 0.6);
    }
    const best = list => {
      let top = null, topV = -1;
      for (const q of list) {
        let v = value(q, L, probeP[q.id]) * (0.92 + 0.16 * rnd());
        if (q.level === 3 && miss[q.sub] && !rareSub[q.sub]) v *= MISS_DECAY ** miss[q.sub];
        if (v > topV) { topV = v; top = q; }
      }
      return [top, topV];
    };
    // 小分類を試す順番: 当たりそうな(ありふれた)ものから
    const likeliest = list => {
      let top = null, topV = -1;
      for (const q of list) {
        let none = 1;
        for (const [i, w] of q.links) if (w >= 1) none *= 1 - sig(L[i]);
        const v = (1 - none) * (0.92 + 0.16 * rnd());
        if (v > topV) { topV = v; top = q; }
      }
      return top;
    };
    const l2In = c => subsOf[c].filter(s => subA[s] === undefined && !asked.has("L2:" + s)).map(s => questions["L2:" + s]);
    const l3In = s => allQ.filter(x => x.level === 3 && x.sub === s && !asked.has(x.id));

    // マニアックな小分類に「はい」が出たら、どの性癖なのかを本人に確かめる。
    // 当たりが出るまで続け(「はい」なら5回、「たぶんそう」なら3回外れるまで)、当たりが出たあとも有力な候補が残っていれば聞く
    const confirmIn = s => {
      if (!(subA[s] > 0) || !rareSub[s]) return null;
      const rest = l3In(s), asks = l3n[s] || 0;
      if (!rest.length || asks >= 6) return null;
      if (!subHit[s]) return (miss[s] || 0) < (subA[s] >= 1 ? 5 : 3) ? best(rest)[0] : null;
      const strong = rest.filter(q => sig(L[q.kink]) >= 0.3);
      return strong.length ? best(strong)[0] : null;
    };
    // ひとつの大分類を掘る。depth: 小分類をいくつまで試すか
    const explore = (c, depth) => {
      if (!(catA[c] > 0)) return null;
      for (const s of subsOf[c]) { const q = confirmIn(s); if (q) return q; }
      if (catHit[c] || (probesIn[c] || 0) >= depth) return null;
      const rest = l2In(c);
      return rest.length ? likeliest(rest) : null;
    };
    const depthOf = c => rareCat[c] ? 9 : catA[c] >= 1 ? 2 : 1;

    // 1) 大分類をひと通り聞く。「はい」寄りが出たらその場で掘る。
    //    マニアックな大分類は当たりが出るまで、ふつうの大分類は1〜2問だけ(残りの大分類を聞く分は必ず残す)
    const l1 = allQ.filter(x => x.level === 1 && !asked.has(x.id));
    if (l1.length) {
      if (lastL1 && LIMIT - n > l1.length) {
        const q = explore(lastL1, depthOf(lastL1));
        if (q) return q.id;
      }
      // 順番は毎回変わるが、マニアックな大分類ほど早めに聞く(掘るための問数を確保するため)
      const w = l1.map(q => rareCat[q.cat] ? 3 : q.cat === "POWER" ? 2 : 1);
      let r = rnd() * w.reduce((x, y) => x + y, 0);
      for (let i = 0; i < l1.length; i++) if ((r -= w[i]) < 0) return l1[i].id;
      return l1[l1.length - 1].id;
    }

    // 2) 残りの問数の使い道。優先順位は
    //    a. マニアックな大分類で、まだ掘り終えていないところ
    //    b. レアで、しかも持っていそうな性癖を本人に直接確かめる
    //    c. マニアックな小分類に「はい」が出ているのに、まだ中身を確かめていないところ
    //    d. 「はい」と言い切ったのに、中からはっきりした「はい」がまだ出ていない大分類(手がかりの少ない順)
    //    f. 仕上げ: 結果に出そうな10個を、上から順に本人に確かめる
    for (const c of CATS) if (rareCat[c.id]) { const q = explore(c.id, 9); if (q) return q.id; }
    const l3 = allQ.filter(x => x.level === 3 && !asked.has(x.id));
    const [hq, hv] = best(l3);
    if (hq && hv >= HOT) return hq.id;
    for (const c of CATS) for (const s of subsOf[c.id]) { const q = confirmIn(s); if (q) return q.id; }
    if (LIMIT - n > 2) {
      const open = CATS.filter(c => catA[c.id] >= 1 && !(catHit[c.id] >= 1) && l2In(c.id).length);
      if (open.length) {
        open.sort((x, y) => ((catHit[x.id] || 0) - (catHit[y.id] || 0)) || ((probesIn[x.id] || 0) - (probesIn[y.id] || 0)));
        return likeliest(l2In(open[0].id)).id;
      }
      // d2. 「好き」寄りの大分類の中にある、マニアックな小分類(体の音・素材・覆面など)は、ひとこと聞いておく
      const deep = [];
      for (const c of CATS) if (catA[c.id] > 0) for (const q of l2In(c.id)) if (rareSub[q.sub]) deep.push([catA[c.id], q]);
      if (deep.length) { deep.sort((x, y) => y[0] - x[0]); return likeliest(deep.filter(x => x[0] === deep[0][0]).map(x => x[1])).id; }
    }
    // e. 「好き」寄りの大分類のうち、まだ聞いていない小分類。当たりそうで、当たれば影響が大きいものから(仕上げの問数は残す)
    if (LIMIT - n > VERIFY_KEEP) {
      const cand = [];
      for (const c of CATS) if (catA[c.id] > 0) {
        if (!catHit[c.id] && catA[c.id] < 1 && (probesIn[c.id] || 0) >= 2) continue;
        for (const q of l2In(c.id)) { if (!probeP[q.id]) probeP[q.id] = 0; cand.push(q); }
      }
      const [q, v] = best(cand);
      if (q && v >= 0.5) return q.id;
    }
    // f. 仕上げ: いま結果に出そうな10個のうち、まだ本人に確かめていないものを上から順に聞く(外れなら結果から落ちる)
    const P = L.map(sig);
    const top = kinks.map((k, i) => i).sort((x, y) => rankScore(P[y], kinks[y].r) - rankScore(P[x], kinks[x].r)).slice(0, 10);
    for (const i of top) {
      const id = "L3:" + kinks[i].id;
      if (!asked.has(id) && P[i] < 0.9 && P[i] >= 0.4) return id;
    }
    const [q, v] = best(allQ.filter(x => x.level > 1 && !asked.has(x.id) && (x.level === 3 || subA[x.sub] === undefined)));
    if (!q || (n >= MIN_Q && v < EXTEND_T)) return null;
    return q.id;
  }

  // 結果に並べる順番。同じくらい確からしいなら、ありふれた性癖よりその人らしい(レアな)性癖を上に出す
  const rankScore = (p, r) => p * (0.78 + 0.44 * r / 100);

  const TIERS = [[90, "UR"], [75, "SSR"], [50, "SR"], [25, "R"], [0, "N"]];
  const tierOf = r => TIERS.find(t => r >= t[0])[1];

  const ZONES = [
    { min: 0,  name: "水面",   title: "清澈溪流的普通人",   note: "清澈得令人吃惊。王道正中，可以安心讲出口的喜好。" },
    { min: 10, name: "浅滩",   title: "走在王道上的行者",   note: "以多数人都会点头的喜好为主。脚还踩着水底。" },
    { min: 25, name: "港湾",   title: "讲究派",             note: "王道之中，已能看见你绝不让步的讲究。" },
    { min: 40, name: "近海",   title: "懂行的探索者",       note: "懂的人才懂的喜好。离岸边已经相当远了。" },
    { min: 55, name: "沼",     title: "沼的住民",           note: "一片像样的沼。混着那种一开口就要挑对象的喜好。" },
    { min: 70, name: "深海",   title: "深海住民",           note: "来到了光都照不到的深度。同道之人少而精。" },
    { min: 85, name: "海沟",   title: "业障深重的求道者",   note: "相当可观的深度。能潜到这里的人并不多见。" },
    { min: 95, name: "深渊",   title: "癖好的奇点",         note: "已达测量极限。深渊那边，正回望你。" }
  ];
  const zoneOf = score => { let z = ZONES[0]; for (const x of ZONES) if (score >= x.min) z = x; return z; };

  function result(qa) {
    const L = posterior(qa);
    const P = L.map(sig);
    const order = kinks.map((k, i) => i).sort((a, b) => rankScore(P[b], kinks[b].r) - rankScore(P[a], kinks[a].r) || kinks[a].r - kinks[b].r);
    // 本人が直接「いいえ」「たぶん違う」と答えた性癖は、結果の10個には入れない
    const denied = new Set();
    for (const [qid, a] of qa) { const q = questions[qid]; if (q && q.level === 3 && a < 0) denied.add(q.kink); }
    const picks = order.filter(i => !denied.has(i)).slice(0, 10).map(i => ({ ...kinks[i], p: P[i], tier: tierOf(kinks[i].r) }));

    // 特殊性癖度 = 「いちばん深い性癖の深さ」と「レアな性癖をどれだけ抱えているか」の合成
    const vals = [];
    let mass = 0;
    kinks.forEach((k, i) => {
      const c = held(P[i]);
      if (!c) return;
      vals.push(c * k.r * Math.pow(k.r / 100, 0.15));   // ありふれた性癖は、いくつ当てはまっても深さにはほとんど効かない
      mass += c * Math.pow(k.r / 100, 2.5);
    });
    vals.sort((a, b) => b - a);
    const peak = 0.5 * (vals[0] || 0) + 0.3 * (vals[1] || 0) + 0.2 * (vals[2] || 0);
    const breadth = 1 - Math.exp(-mass / 2.4);
    const score = clamp(Math.round((0.62 * peak + 38 * breadth) * 1.04), 0, 100);

    const cats = CATS.map(c => {
      const ps = kinks.map((k, i) => (k.cat === c.id ? P[i] : -1)).filter(x => x >= 0).sort((a, b) => b - a);
      return { id: c.id, label: c.label, v: (ps[0] + ps[1] + ps[2]) / 3 };
    });
    return { score, zone: zoneOf(score), picks, cats, peak, breadth };
  }

  return { next, result, posterior, questions, kinks, ZONES, zoneOf, tierOf, MIN_Q, MAX_Q };
})();

if (typeof module !== "undefined") module.exports = { Engine };
