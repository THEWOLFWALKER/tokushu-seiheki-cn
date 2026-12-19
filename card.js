// 特殊性癖度チェッカー 結果を1枚の縦長画像(PNG)に描く
// ResultCard.render(model) → Promise<Blob>
// model: { num, unit, zone, title, note, depth(0〜1), magma,
//          ladder:[{pct,name,title,here}], picks:[{no,name,tier,cat,desc,pct}], rest:[見出し,説明]|null,
//          cats:[{label,pct}]|null, url }
const ResultCard = (() => {
  const W = 1080, PAD = 64, INNER = W - PAD * 2;
  const BODY = '"Noto Sans SC", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  const DISPLAY = '"Dela Gothic One", ' + BODY;
  const mix = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
  const rgb = c => `rgb(${c[0]},${c[1]},${c[2]})`;
  const ABYSS = [9, 6, 19], SHALLOW = [24, 119, 166];

  function theme(m) {
    if (m.magma) return { top: [16, 3, 5], bottom: [74, 13, 7], glow: "#ffb53d", halo: "rgba(255,110,20,.8)", onGlow: "#2a0a00", lumen: "#ffd9a8",
      ink: "#fff3ea", dim: "#efcdbd", line: "rgba(255,190,150,.3)", soft: "rgba(255,181,61,.2)", ssr: "#fff3ea" };
    const sea = mix(SHALLOW, ABYSS, m.depth);
    return { top: sea, bottom: mix(sea, ABYSS, 0.62), glow: "#ff7ab8", halo: "rgba(255,122,184,.55)", onGlow: "#2a0618", lumen: "#7fe6dc",
      ink: "#eef2ff", dim: "#bcc8e4", line: "rgba(255,255,255,.2)", soft: "rgba(255,122,184,.2)", ssr: "#ffd3e7" };
  }

  // 日本語の折り返し。行頭に句読点や閉じかっこが来ないようにする
  function wrap(ctx, text, maxW) {
    const lines = []; let line = "";
    for (const ch of text) {
      if (ctx.measureText(line + ch).width > maxW && line && !"，。、；：？！…）」』】》〉”’".includes(ch)) { lines.push(line); line = ch; }
      else line += ch;
    }
    if (line) lines.push(line);
    return lines;
  }
  function fit(ctx, text, maxW) {
    if (ctx.measureText(text).width <= maxW) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(t + "…").width > maxW) t = t.slice(0, -1);
    return t + "…";
  }
  function box(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }

  // H があれば背景も描く。戻り値は全体の高さ
  function paint(ctx, m, H) {
    const c = theme(m);
    const font = (weight, size, family = BODY) => { ctx.font = `${weight} ${size}px ${family}`; };
    const text = (s, x, y, color, align = "left") => { ctx.fillStyle = color; ctx.textAlign = align; ctx.fillText(s, x, y); };
    const heading = (s, y) => { font(900, 38); text(s, PAD, y, c.ink); };

    if (H) {
      const g = ctx.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, rgb(c.top)); g.addColorStop(1, rgb(c.bottom));
      ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
      if (m.magma) {
        const r = ctx.createRadialGradient(W / 2, H + 260, 0, W / 2, H + 260, 900);
        r.addColorStop(0, "rgba(255,179,71,.9)"); r.addColorStop(.45, "rgba(200,60,14,.55)"); r.addColorStop(1, "rgba(120,20,8,0)");
        ctx.fillStyle = r; ctx.fillRect(0, 0, W, H);
      }
      let seed = 12345; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;   // 泡(マグマでは火の粉)
      for (let i = 0; i < 70; i++) {
        const x = rnd() * W, y = rnd() * H, r = 2 + rnd() * 9, a = .06 + rnd() * .12;
        ctx.beginPath(); ctx.arc(x, y, m.magma ? r * .5 : r, 0, 6.3);
        if (m.magma) { ctx.fillStyle = `rgba(255,176,70,${a * 1.6})`; ctx.fill(); }
        else { ctx.strokeStyle = `rgba(255,255,255,${a})`; ctx.lineWidth = 2; ctx.stroke(); }
      }
    }
    ctx.textBaseline = "alphabetic";

    // ── 見出し: 数字と称号 ──
    let y = PAD + 30;
    font(700, 26); text("特殊癖好度测试　测试结果", PAD, y, c.lumen);
    y += 70; font(900, 40); text("你的特殊癖好度", PAD, y, c.ink);
    y += 236;
    font(400, 250, DISPLAY);
    ctx.shadowColor = c.halo; ctx.shadowBlur = 60;
    text(m.num, PAD - 8, y, c.glow);
    if (m.unit) { const w = ctx.measureText(m.num).width; font(400, 96, DISPLAY); text("%", PAD - 8 + w + 10, y, c.glow); }
    ctx.shadowBlur = 0; ctx.shadowColor = "transparent";
    y += 70; font(700, 30); text("深度：" + m.zone, PAD, y, c.lumen);
    font(900, 56);
    for (const line of wrap(ctx, m.title, INNER)) { y += 72; text(line, PAD, y, c.ink); }
    y += 18; font(500, 30);
    for (const line of wrap(ctx, m.note, INNER)) { y += 50; text(line, PAD, y, c.ink); }

    // ── 深度チャート ──
    y += 104; heading("深度图表", y); y += 22;
    const railTop = y + 8;
    for (const z of m.ladder) {
      if (z.here) {
        const g = ctx.createLinearGradient(PAD, 0, W - PAD, 0);
        g.addColorStop(0, c.soft); g.addColorStop(.85, "rgba(0,0,0,0)");
        ctx.fillStyle = g; ctx.fillRect(PAD + 6, y + 6, INNER - 6, 52);
      }
      font(500, 24); text(z.pct, PAD + 40, y + 41, z.here ? c.ink : c.dim);
      font(700, 28); text(z.name, PAD + 232, y + 42, z.here ? c.glow : c.ink);
      font(z.here ? 700 : 500, 26); text(z.title + (z.here ? "　← 你" : ""), PAD + 372, y + 41, z.here ? c.ink : c.dim);
      if (z.here) { ctx.beginPath(); ctx.arc(PAD + 6, y + 32, 13, 0, 6.3); ctx.fillStyle = c.glow; ctx.shadowColor = c.glow; ctx.shadowBlur = 22; ctx.fill(); ctx.shadowBlur = 0; ctx.shadowColor = "transparent"; }
      else { ctx.fillStyle = c.line; ctx.fillRect(PAD - 4, y + 31, 20, 2); }
      y += 52;
    }
    ctx.fillStyle = c.line; ctx.fillRect(PAD + 5, railTop, 3, y - railTop);

    // ── 予測された性癖 ──
    y += 96; heading("AI 预测出的你的癖好", y); y += 26;
    const nameX = PAD + 88, rightW = 210;
    for (const p of m.picks) {
      ctx.fillStyle = c.line; ctx.fillRect(PAD, y, INNER, 1.5);
      font(400, 34, DISPLAY); text(p.no, PAD, y + 54, c.dim);
      // レア度バッジの幅を先に測り、名前が長いときは文字を小さくして収める
      font(400, 20, DISPLAY); const bw = ctx.measureText(p.tier).width + 26;
      let size = 36; font(700, size);
      const room = INNER - 88 - rightW - bw - 16;
      while (size > 26 && ctx.measureText(p.name).width > room) { size -= 2; font(700, size); }
      const name = fit(ctx, p.name, room);
      text(name, nameX, y + 54, c.ink);
      const bx = nameX + ctx.measureText(name).width + 16, by = y + 26;
      box(ctx, bx, by, bw, 36, 5);
      if (p.tier === "UR") { ctx.fillStyle = c.glow; ctx.fill(); }
      else {
        if (p.tier === "SSR") { ctx.fillStyle = c.soft; ctx.fill(); }
        ctx.strokeStyle = p.tier === "N" ? c.line : p.tier === "R" ? c.lumen : c.glow; ctx.lineWidth = 2; ctx.stroke();
      }
      font(400, 20, DISPLAY);
      text(p.tier, bx + bw / 2, by + 26, p.tier === "UR" ? c.onGlow : p.tier === "SSR" ? c.ssr : p.tier === "SR" ? c.glow : p.tier === "R" ? c.lumen : c.ink, "center");
      font(400, 34, DISPLAY); text(p.pct + "%", W - PAD, y + 54, c.lumen, "right");
      const pw = ctx.measureText(p.pct + "%").width;
      font(500, 20); text("确信度", W - PAD - pw - 12, y + 52, c.dim, "right");
      font(500, 25); text(fit(ctx, p.cat + "｜" + p.desc, INNER - 88), nameX, y + 96, c.dim);
      ctx.fillStyle = c.line; ctx.fillRect(nameX, y + 114, INNER - 88, 6);
      ctx.fillStyle = c.lumen; ctx.fillRect(nameX, y + 114, (INNER - 88) * p.pct / 100, 6);
      y += 142;
    }
    if (m.rest) {
      ctx.fillStyle = c.line; ctx.fillRect(PAD, y, INNER, 1.5);
      font(400, 34, DISPLAY); text("04", PAD, y + 54, c.dim);
      font(700, 34); text(m.rest[0], nameX, y + 54, c.dim);
      font(500, 25); let ry = y + 60;
      for (const line of wrap(ctx, m.rest[1], INNER - 88)) { ry += 38; text(line, nameX, ry, c.dim); }
      y = ry + 28;
    }

    // ── ジャンル別の傾向(2列) ──
    if (m.cats) {
      y += 82; heading("各类别倾向", y); y += 30;
      const colW = (INNER - 56) / 2, rows = Math.ceil(m.cats.length / 2);
      m.cats.forEach((g, i) => {
        const x = PAD + (i >= rows ? colW + 56 : 0), gy = y + (i % rows) * 54;
        font(500, 25); text(fit(ctx, g.label, 228), x, gy + 34, c.ink);
        const bx = x + 236, bwid = colW - 236 - 58;
        ctx.fillStyle = c.line; ctx.fillRect(bx, gy + 20, bwid, 12);
        const gr = ctx.createLinearGradient(bx, 0, bx + bwid, 0); gr.addColorStop(0, c.lumen); gr.addColorStop(1, c.glow);
        ctx.fillStyle = gr; ctx.fillRect(bx, gy + 20, bwid * g.pct / 100, 12);
        font(500, 24); text(String(g.pct), x + colW, gy + 34, c.dim, "right");
      });
      y += rows * 54;
    }

    // ── フッター ──
    y += 64; ctx.fillStyle = c.line; ctx.fillRect(PAD, y, INNER, 1.5);
    y += 58; font(700, 28); text("#特殊癖好度测试", PAD, y, c.lumen);
    if (m.url) { font(500, 22); text(fit(ctx, m.url, INNER - 380), W - PAD, y, c.dim, "right"); }
    return y + PAD - 10;
  }

  async function render(m) {
    // 画像に使う文字のフォントを読み込んでから描く(読み込めなければ端末の書体で描く)
    const all = JSON.stringify(m) + "特殊癖好度测试结果你的深度图表预测出的癖好各类别倾向确信度←｜#%0123456789";
    const loads = [`900 40px "Noto Sans SC"`, `700 40px "Noto Sans SC"`, `500 40px "Noto Sans SC"`, `400 40px "Dela Gothic One"`]
      .map(f => document.fonts.load(f, all).catch(() => {}));
    await Promise.race([Promise.all(loads), new Promise(r => setTimeout(r, 4000))]);

    const probe = document.createElement("canvas"); probe.width = W; probe.height = 8;
    const H = Math.ceil(paint(probe.getContext("2d"), m, 0));
    const canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
    paint(canvas.getContext("2d"), m, H);
    return new Promise((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error("toBlob")), "image/png"));
  }

  return { render };
})();
