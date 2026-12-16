(function (global) {
  "use strict";

  const FONT_FAMILY = '"Sarabun", "Leelawadee UI", "Tahoma", sans-serif';
  const PAGE_W = 1240;
  const PAGE_H = 1754; // A4 portrait at 150 DPI

  function getExportSlice(data, config) {
    const Medical = global.HealthApp.Medical;
    const bounds = Medical.getDateBounds(config.range, config.start, config.end);
    const bpRecords = Medical.filterBPRecords(data.bpRecords || [], bounds, "all");
    const stats = Medical.computeBPStats(bpRecords, data.profile.targetSys, data.profile.targetDia);
    const adherence = Medical.computeMedAdherence(data, bounds);
    const labsDesc = (data.labRecords || []).slice().sort(function (a, b) {
      return (b.date || "").localeCompare(a.date || "");
    });
    return {
      bounds: bounds,
      bpRecords: bpRecords,
      stats: stats,
      adherence: adherence,
      latestLab: labsDesc[0] || null,
      labsDesc: labsDesc
    };
  }

  // ==================== 1. LINE TEXT GENERATOR ====================
  function generateLineText(data, config) {
    const Medical = global.HealthApp.Medical;
    const slice = getExportSlice(data, config);
    const prof = data.profile || {};
    const lines = [];

    lines.push("📋 รายงานติดตามความดันโลหิต & การกินยา");
    lines.push("ช่วงข้อมูล: " + slice.bounds.label);
    lines.push("────────────────────────");

    if (config.includeProfile) {
      if (prof.name) lines.push("👤 ผู้ป่วย: " + prof.name + (prof.age ? " (" + prof.age + ")" : ""));
      if (prof.hn) lines.push("🏥 HN: " + prof.hn);
      if (prof.doctor) lines.push("🩺 แพทย์ประจำตัว: " + prof.doctor);
      if (prof.conditions) lines.push("📌 โรคประจำตัว: " + prof.conditions);
      lines.push("🎯 เป้าหมาย: ความดัน <" + (prof.targetSys || 130) + "/" + (prof.targetDia || 80) + " mmHg | LDL <" + (prof.targetLdl || 100) + " mg/dL");
      lines.push("");
    }

    lines.push("❤️ สรุปความดันโลหิต (วัดทั้งหมด " + slice.stats.count + " ครั้ง)");
    if (slice.stats.count > 0) {
      const avgCls = Medical.classifyBP(slice.stats.avgSys, slice.stats.avgDia);
      lines.push("• ค่าเฉลี่ยรวม: " + slice.stats.avgSys + "/" + slice.stats.avgDia + " mmHg (ชีพจร " + slice.stats.avgPulse + ") [" + avgCls.label + "]");
      if (slice.stats.morningAvg) {
        lines.push("• เฉลี่ยช่วงเช้า (" + slice.stats.morningAvg.count + " ครั้ง): " + slice.stats.morningAvg.sys + "/" + slice.stats.morningAvg.dia + " mmHg");
      }
      if (slice.stats.eveningAvg) {
        lines.push("• เฉลี่ยช่วงเย็น (" + slice.stats.eveningAvg.count + " ครั้ง): " + slice.stats.eveningAvg.sys + "/" + slice.stats.eveningAvg.dia + " mmHg");
      }
      lines.push("• ค่าต่ำสุด–สูงสุด: ตัวบน " + slice.stats.minSys + "–" + slice.stats.maxSys + " / ตัวล่าง " + slice.stats.minDia + "–" + slice.stats.maxDia);
      lines.push("• เกินเป้าหมาย (" + (prof.targetSys || 130) + "/" + (prof.targetDia || 80) + "): " + slice.stats.overTargetCount + " ครั้ง");
    } else {
      lines.push("• ยังไม่มีข้อมูลการวัดในช่วงเวลานี้");
    }
    lines.push("");

    if (config.includeLDL) {
      lines.push("🧪 ผลตรวจไขมันในเลือด (LDL)");
      if (slice.latestLab) {
        const l = slice.latestLab;
        const ldlCls = Medical.classifyLDL(l.ldl, prof.targetLdl);
        lines.push("• ล่าสุดวันที่ " + Medical.formatThaiDateFull(l.date) + (l.place ? " (" + l.place + ")" : ""));
        lines.push("  - LDL-C: " + l.ldl + " mg/dL [" + ldlCls.label + "]");
        const extras = [];
        if (l.tc) extras.push("TC: " + l.tc);
        if (l.hdl) extras.push("HDL: " + l.hdl);
        if (l.tg) extras.push("TG: " + l.tg);
        if (extras.length) lines.push("  - " + extras.join(" | ") + " mg/dL");
        if (l.note) lines.push("  - หมายเหตุ: " + l.note);
      } else {
        lines.push("• ยังไม่มีบันทึกผลตรวจเลือด");
      }
      lines.push("");
    }

    if (config.includeMeds) {
      lines.push("💊 สรุปการกินยาประจำ (" + slice.adherence.rate + "% จากวันที่บันทึก " + slice.adherence.daysLogged + " วัน)");
      const activeMeds = (data.medRegimen || []).filter(function (m) { return m.active !== false; });
      if (activeMeds.length) {
        activeMeds.forEach(function (m) {
          const stat = slice.adherence.byMed.find(function (x) { return x.med.id === m.id; });
          const statTxt = stat && stat.loggedDays > 0 ? " (ทาน " + stat.taken + "/" + stat.loggedDays + " วัน)" : "";
          lines.push("• " + m.name + " " + m.dose + " [" + m.slot + "]" + statTxt);
        });
      } else {
        lines.push("• ยังไม่ได้ตั้งค่ารายการยา");
      }
      lines.push("");
    }

    if (config.includeDaily && slice.bpRecords.length > 0) {
      lines.push("📅 บันทึกรายวัน (ล่าสุด):");
      const maxRows = Math.min(slice.bpRecords.length, 30);
      for (let i = 0; i < maxRows; i++) {
        const r = slice.bpRecords[i];
        const cls = Medical.classifyBP(r.sys, r.dia);
        const pTag = r.period === "morning" ? "เช้า" : r.period === "evening" ? "เย็น" : "วัน";
        const twoTxt = r.readings && r.readings.length === 2
          ? " [เฉลี่ย 2 ครั้ง: " + r.readings[0].sys + "/" + r.readings[0].dia + ", " + r.readings[1].sys + "/" + r.readings[1].dia + "]"
          : "";
        const medTxt = config.includeMeds ? " | ยา: " + Medical.getDayMedSummaryText(data, r.date) : "";
        const symTxt = r.symptom && r.symptom !== "ปกติ ไม่มีอาการ" ? " | อาการ: " + r.symptom : "";
        const noteTxt = r.note ? " (" + r.note + ")" : "";
        lines.push("• " + Medical.formatThaiDate(r.date) + " " + r.time + " [" + pTag + "] " + r.sys + "/" + r.dia + " (P:" + r.pulse + ") " + cls.short + twoTxt + medTxt + symTxt + noteTxt);
      }
      if (slice.bpRecords.length > maxRows) {
        lines.push("...และอีก " + (slice.bpRecords.length - maxRows) + " รายการ (ดูทั้งหมดในไฟล์ PDF)");
      }
    }

    return lines.join("\n");
  }

  // ==================== 2. CANVAS REPORT RENDERER (PNG & PDF) ====================
  function drawRoundRect(ctx, x, y, w, h, r, fill, stroke) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
  }

  function truncateText(ctx, text, maxWidth) {
    const s = String(text || "");
    if (ctx.measureText(s).width <= maxWidth) return s;
    let out = s;
    while (out.length > 1 && ctx.measureText(out + "…").width > maxWidth) {
      out = out.slice(0, -1);
    }
    return out + "…";
  }

  function createPageCanvas() {
    const c = document.createElement("canvas");
    c.width = PAGE_W;
    c.height = PAGE_H;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, PAGE_W, PAGE_H);
    return { canvas: c, ctx: ctx };
  }

  function drawTableHeader(ctx, y, includeMeds) {
    drawRoundRect(ctx, 50, y, PAGE_W - 100, 42, 6, "#f1f5f9", "#cbd5e1");
    ctx.fillStyle = "#334155";
    ctx.font = "700 18px " + FONT_FAMILY;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const cy = y + 21;
    ctx.fillText("วันที่ / เวลา", 64, cy);
    ctx.fillText("ช่วง", 250, cy);
    ctx.fillText("SYS / DIA", 340, cy);
    ctx.fillText("ชีพจร", 475, cy);
    ctx.fillText("ระดับ", 560, cy);
    if (includeMeds) {
      ctx.fillText("ยาวันนั้น", 700, cy);
      ctx.fillText("อาการ / หมายเหตุ", 860, cy);
    } else {
      ctx.fillText("อาการ / หมายเหตุ", 700, cy);
    }
    return y + 42;
  }

  function drawTableRow(ctx, y, row, data, includeMeds, isAlt) {
    const Medical = global.HealthApp.Medical;
    const rowH = 38;
    if (isAlt) {
      ctx.fillStyle = "#f8fafc";
      ctx.fillRect(50, y, PAGE_W - 100, rowH);
    }
    ctx.strokeStyle = "#e2e8f0";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(50, y + rowH);
    ctx.lineTo(PAGE_W - 50, y + rowH);
    ctx.stroke();

    const cy = y + rowH / 2;
    ctx.textBaseline = "middle";
    ctx.textAlign = "left";

    ctx.fillStyle = "#0f172a";
    ctx.font = "600 17px " + FONT_FAMILY;
    ctx.fillText(Medical.formatThaiDate(row.date) + " " + row.time, 64, cy);

    ctx.fillStyle = "#475569";
    ctx.font = "17px " + FONT_FAMILY;
    ctx.fillText(row.period === "morning" ? "เช้า" : row.period === "evening" ? "เย็น" : "วัน", 250, cy);

    ctx.fillStyle = "#0f172a";
    ctx.font = "700 18px " + FONT_FAMILY;
    ctx.fillText(row.sys + "/" + row.dia, 340, cy);

    ctx.fillStyle = "#334155";
    ctx.font = "17px " + FONT_FAMILY;
    ctx.fillText(String(row.pulse), 485, cy);

    const cls = Medical.classifyBP(row.sys, row.dia);
    ctx.fillStyle = cls.color;
    ctx.font = "700 17px " + FONT_FAMILY;
    ctx.fillText(cls.short, 560, cy);

    const noteParts = [];
    if (row.readings && row.readings.length === 2) {
      noteParts.push("2x: " + row.readings[0].sys + "/" + row.readings[0].dia + ", " + row.readings[1].sys + "/" + row.readings[1].dia);
    }
    if (row.symptom && row.symptom !== "ปกติ ไม่มีอาการ") noteParts.push(row.symptom);
    if (row.note) noteParts.push(row.note);
    const noteStr = noteParts.join(" • ") || "-";

    ctx.fillStyle = "#475569";
    ctx.font = "16px " + FONT_FAMILY;
    if (includeMeds) {
      ctx.fillText(truncateText(ctx, Medical.getDayMedSummaryText(data, row.date), 145), 700, cy);
      ctx.fillText(truncateText(ctx, noteStr, 315), 860, cy);
    } else {
      ctx.fillText(truncateText(ctx, noteStr, 470), 700, cy);
    }

    return y + rowH;
  }

  function renderReportPages(data, config) {
    const Medical = global.HealthApp.Medical;
    const Charts = global.HealthApp.Charts;
    const slice = getExportSlice(data, config);
    const prof = data.profile || {};
    const pages = [];

    // ---- PAGE 1 ----
    const p1 = createPageCanvas();
    const ctx = p1.ctx;

    // Header Banner
    drawRoundRect(ctx, 50, 40, PAGE_W - 100, 108, 12, "#0b4f6c", null);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 30px " + FONT_FAMILY;
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.fillText("รายงานติดตามความดันโลหิต การกินยา และไขมัน LDL", 76, 58);

    ctx.font = "19px " + FONT_FAMILY;
    ctx.fillStyle = "#e0f2fe";
    ctx.fillText("ช่วงข้อมูล: " + slice.bounds.label, 76, 104);

    ctx.textAlign = "right";
    ctx.fillText("พิมพ์วันที่: " + Medical.formatThaiDateFull(global.HealthApp.Storage.formatDateISO(new Date())), PAGE_W - 76, 104);

    let y = 168;

    // Patient Info Card
    if (config.includeProfile) {
      drawRoundRect(ctx, 50, y, PAGE_W - 100, 106, 10, "#f8fafc", "#cbd5e1");
      ctx.textAlign = "left";
      ctx.fillStyle = "#0f172a";
      ctx.font = "700 20px " + FONT_FAMILY;
      ctx.fillText("ผู้ป่วย: " + (prof.name || "ไม่ได้ระบุชื่อ") + (prof.age ? "  (" + prof.age + ")" : ""), 70, y + 16);

      ctx.font = "18px " + FONT_FAMILY;
      ctx.fillStyle = "#334155";
      ctx.fillText("HN: " + (prof.hn || "-") + "   |   แพทย์ประจำตัว: " + (prof.doctor || "-"), 70, y + 48);
      ctx.fillText("โรคประจำตัว: " + (prof.conditions || "-") + "   |   เป้าหมาย: <" + (prof.targetSys || 130) + "/" + (prof.targetDia || 80) + " mmHg, LDL <" + (prof.targetLdl || 100), 70, y + 76);
      y += 124;
    }

    // 4 KPI Cards
    const boxW = (PAGE_W - 100 - 36) / 4;
    const avgCls = Medical.classifyBP(slice.stats.avgSys, slice.stats.avgDia);
    const kpis = [
      {
        title: "ความดันเฉลี่ย (" + slice.stats.count + " ครั้ง)",
        val: slice.stats.count ? slice.stats.avgSys + "/" + slice.stats.avgDia : "-",
        sub: slice.stats.count ? "ชีพจร " + slice.stats.avgPulse + " • " + avgCls.label : "ไม่มีข้อมูล",
        color: avgCls.color
      },
      {
        title: "เปรียบเทียบ เช้า / เย็น",
        val: (slice.stats.morningAvg ? slice.stats.morningAvg.sys + "/" + slice.stats.morningAvg.dia : "-") + " | " + (slice.stats.eveningAvg ? slice.stats.eveningAvg.sys + "/" + slice.stats.eveningAvg.dia : "-"),
        sub: "เกินเป้า " + slice.stats.overTargetCount + " ครั้ง",
        color: "#0b4f6c"
      },
      {
        title: "วินัยการกินยา",
        val: slice.adherence.daysLogged ? slice.adherence.rate + "%" : "-",
        sub: slice.adherence.daysLogged ? "ทาน " + slice.adherence.totalTaken + "/" + slice.adherence.totalScheduled + " มื้อ (" + slice.adherence.daysLogged + " วัน)" : "ยังไม่บันทึกยา",
        color: slice.adherence.rate >= 85 ? "#16a34a" : "#ea580c"
      },
      {
        title: "ผล LDL ล่าสุด",
        val: slice.latestLab ? slice.latestLab.ldl + " mg/dL" : "-",
        sub: slice.latestLab ? Medical.formatThaiDate(slice.latestLab.date) + " • " + Medical.classifyLDL(slice.latestLab.ldl, prof.targetLdl).label : "ยังไม่มีผลเลือด",
        color: slice.latestLab ? Medical.classifyLDL(slice.latestLab.ldl, prof.targetLdl).color : "#64748b"
      }
    ];

    kpis.forEach(function (k, idx) {
      const bx = 50 + idx * (boxW + 12);
      drawRoundRect(ctx, bx, y, boxW, 108, 10, "#ffffff", "#cbd5e1");
      ctx.fillStyle = "#64748b";
      ctx.font = "600 16px " + FONT_FAMILY;
      ctx.textAlign = "left";
      ctx.fillText(truncateText(ctx, k.title, boxW - 24), bx + 14, y + 14);

      ctx.fillStyle = k.color;
      ctx.font = "700 25px " + FONT_FAMILY;
      ctx.fillText(truncateText(ctx, k.val, boxW - 24), bx + 14, y + 42);

      ctx.fillStyle = "#475569";
      ctx.font = "15px " + FONT_FAMILY;
      ctx.fillText(truncateText(ctx, k.sub, boxW - 24), bx + 14, y + 78);
    });
    y += 126;

    // Embedded BP Trend Chart
    drawRoundRect(ctx, 50, y, PAGE_W - 100, 310, 10, "#ffffff", "#cbd5e1");
    ctx.fillStyle = "#0f172a";
    ctx.font = "700 19px " + FONT_FAMILY;
    ctx.textAlign = "left";
    ctx.fillText("กราฟแนวโน้มความดันโลหิต & ชีพจร", 70, y + 14);

    const chartCanvas = document.createElement("canvas");
    chartCanvas.width = PAGE_W - 130;
    chartCanvas.height = 255;
    Charts.drawBPTrendChart(chartCanvas, slice.bpRecords, {
      targetSys: prof.targetSys,
      targetDia: prof.targetDia,
      forceLight: true
    });
    ctx.drawImage(chartCanvas, 65, y + 44);
    y += 328;

    // Active Meds & LDL details box
    if (config.includeMeds || config.includeLDL) {
      const activeMeds = (data.medRegimen || []).filter(function (m) { return m.active !== false; });
      const medLines = activeMeds.slice(0, 4).map(function (m) {
        return "• " + m.name + " (" + m.dose + ") - " + m.slot;
      });
      const boxH = Math.max(94, 42 + medLines.length * 24);
      drawRoundRect(ctx, 50, y, PAGE_W - 100, boxH, 10, "#f8fbff", "#bfdbfe");

      ctx.fillStyle = "#0b4f6c";
      ctx.font = "700 18px " + FONT_FAMILY;
      ctx.fillText("รายการยาประจำตัว & ผลไขมันในเลือด", 70, y + 14);

      ctx.fillStyle = "#1e293b";
      ctx.font = "17px " + FONT_FAMILY;
      if (config.includeMeds && medLines.length) {
        medLines.forEach(function (line, i) {
          ctx.fillText(truncateText(ctx, line, 620), 70, y + 42 + i * 24);
        });
      } else {
        ctx.fillText("• ไม่มีรายการยาที่เลือกแสดง", 70, y + 44);
      }

      if (config.includeLDL && slice.latestLab) {
        const l = slice.latestLab;
        ctx.fillStyle = "#0f172a";
        ctx.font = "700 17px " + FONT_FAMILY;
        ctx.fillText("ผลไขมัน (" + Medical.formatThaiDate(l.date) + "):", 720, y + 42);
        ctx.font = "17px " + FONT_FAMILY;
        ctx.fillText("LDL: " + l.ldl + " | TC: " + (l.tc || "-") + " | HDL: " + (l.hdl || "-") + " | TG: " + (l.tg || "-") + " mg/dL", 720, y + 68);
        if (l.note) {
          ctx.fillStyle = "#475569";
          ctx.fillText(truncateText(ctx, "หมายเหตุ: " + l.note, 450), 720, y + 92);
        }
      }
      y += boxH + 18;
    }

    // Daily Readings Table (Page 1 remaining space)
    const rows = config.includeDaily ? slice.bpRecords : [];
    let rowIdx = 0;

    if (rows.length > 0) {
      ctx.fillStyle = "#0f172a";
      ctx.font = "700 20px " + FONT_FAMILY;
      ctx.textAlign = "left";
      ctx.fillText("ตารางบันทึกความดันโลหิตประจำวัน (" + rows.length + " รายการ)", 50, y);
      y += 30;
      y = drawTableHeader(ctx, y, config.includeMeds);

      while (rowIdx < rows.length && y + 40 <= PAGE_H - 70) {
        y = drawTableRow(ctx, y, rows[rowIdx], data, config.includeMeds, rowIdx % 2 === 1);
        rowIdx++;
      }
    }

    pages.push(p1.canvas);

    // ---- CONTINUATION PAGES (if more rows remain) ----
    while (rowIdx < rows.length) {
      const pn = createPageCanvas();
      const c2 = pn.ctx;

      c2.fillStyle = "#0b4f6c";
      c2.font = "700 22px " + FONT_FAMILY;
      c2.textAlign = "left";
      c2.textBaseline = "top";
      c2.fillText("ตารางบันทึกความดันโลหิตประจำวัน (ต่อ) — " + (prof.name || "ผู้ป่วย"), 50, 44);
      c2.fillStyle = "#64748b";
      c2.font = "17px " + FONT_FAMILY;
      c2.textAlign = "right";
      c2.fillText("ช่วงข้อมูล: " + slice.bounds.label, PAGE_W - 50, 48);

      let y2 = 90;
      y2 = drawTableHeader(c2, y2, config.includeMeds);
      while (rowIdx < rows.length && y2 + 40 <= PAGE_H - 70) {
        y2 = drawTableRow(c2, y2, rows[rowIdx], data, config.includeMeds, rowIdx % 2 === 1);
        rowIdx++;
      }
      pages.push(pn.canvas);
    }

    // Add footers with page numbers
    pages.forEach(function (canvas, idx) {
      const fctx = canvas.getContext("2d");
      fctx.fillStyle = "#64748b";
      fctx.font = "15px " + FONT_FAMILY;
      fctx.textAlign = "left";
      fctx.textBaseline = "bottom";
      fctx.fillText("สร้างจากสมุดบันทึกความดัน & ยาประจำวัน (BP & LDL Tracker)", 50, PAGE_H - 24);
      fctx.textAlign = "right";
      fctx.fillText("หน้า " + (idx + 1) + " / " + pages.length, PAGE_W - 50, PAGE_H - 24);
    });

    return pages;
  }

  // ==================== 3. PURE-JS PDF 1.4 BUILDER ====================
  function base64ToUint8Array(base64) {
    const bin = atob(base64);
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }

  function buildPDFFromCanvases(canvases) {
    // Pure PDF 1.4 generator embedding A4 JPEG images (595.28 x 841.89 pt)
    const enc = new TextEncoder();
    const parts = [];
    const offsets = [0]; // object 0 unused
    let totalLen = 0;

    function pushBytes(u8) {
      parts.push(u8);
      totalLen += u8.length;
    }

    function pushStr(str) {
      pushBytes(enc.encode(str));
    }

    function startObj(id) {
      offsets[id] = totalLen;
      pushStr(id + " 0 obj\n");
    }

    pushStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");

    const pageCount = canvases.length;
    // Object IDs:
    // 1: Catalog
    // 2: Pages
    // For each page i (0..pageCount-1):
    //   pageObj = 3 + i*3
    //   imgObj  = 4 + i*3
    //   cntObj  = 5 + i*3
    const pageIds = [];
    for (let i = 0; i < pageCount; i++) {
      pageIds.push(3 + i * 3);
    }

    startObj(1);
    pushStr("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

    startObj(2);
    pushStr("<< /Type /Pages /Kids [" + pageIds.map(function (id) { return id + " 0 R"; }).join(" ") + "] /Count " + pageCount + " >>\nendobj\n");

    const pdfW = 595.28;
    const pdfH = 841.89;

    for (let i = 0; i < pageCount; i++) {
      const c = canvases[i];
      const jpegDataUrl = c.toDataURL("image/jpeg", 0.92);
      const b64 = jpegDataUrl.split(",")[1];
      const imgBytes = base64ToUint8Array(b64);

      const pageObj = 3 + i * 3;
      const imgObj = 4 + i * 3;
      const cntObj = 5 + i * 3;

      startObj(pageObj);
      pushStr("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + pdfW + " " + pdfH + "] /Resources << /XObject << /Im" + i + " " + imgObj + " 0 R >> >> /Contents " + cntObj + " 0 R >>\nendobj\n");

      startObj(imgObj);
      pushStr("<< /Type /XObject /Subtype /Image /Width " + c.width + " /Height " + c.height + " /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length " + imgBytes.length + " >>\nstream\n");
      pushBytes(imgBytes);
      pushStr("\nendstream\nendobj\n");

      const contentStream = "q\n" + pdfW + " 0 0 " + pdfH + " 0 0 cm\n/Im" + i + " Do\nQ\n";
      startObj(cntObj);
      pushStr("<< /Length " + contentStream.length + " >>\nstream\n" + contentStream + "endstream\nendobj\n");
    }

    const xrefPos = totalLen;
    const totalObjs = 3 + pageCount * 3;
    pushStr("xref\n0 " + totalObjs + "\n");
    pushStr("0000000000 65535 f \n");
    for (let id = 1; id < totalObjs; id++) {
      const off = String(offsets[id]).padStart(10, "0");
      pushStr(off + " 00000 n \n");
    }
    pushStr("trailer\n<< /Size " + totalObjs + " /Root 1 0 R >>\nstartxref\n" + xrefPos + "\n%%EOF");

    return new Blob(parts, { type: "application/pdf" });
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function downloadPNGPages(pages, baseName) {
    pages.forEach(function (canvas, idx) {
      const suffix = pages.length > 1 ? "-page-" + (idx + 1) : "";
      setTimeout(function () {
        canvas.toBlob(function (blob) {
          if (blob) triggerDownload(blob, baseName + suffix + ".png");
        }, "image/png");
      }, idx * 250);
    });
  }

  function downloadPDFPages(pages, filename) {
    const pdfBlob = buildPDFFromCanvases(pages);
    triggerDownload(pdfBlob, filename);
  }

  // ==================== 4. VECTOR PRINT HTML ====================
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildPrintHTML(data, config) {
    const Medical = global.HealthApp.Medical;
    const slice = getExportSlice(data, config);
    const prof = data.profile || {};

    let html = '<div class="print-header">';
    html += '<div><h1>รายงานติดตามความดันโลหิต การกินยา และไขมัน LDL</h1>';
    if (config.includeProfile) {
      html += '<p><strong>ผู้ป่วย:</strong> ' + escapeHtml(prof.name || "-") + ' (' + escapeHtml(prof.age || "-") + ') | <strong>HN:</strong> ' + escapeHtml(prof.hn || "-") + ' | <strong>แพทย์:</strong> ' + escapeHtml(prof.doctor || "-") + '</p>';
      html += '<p><strong>โรคประจำตัว:</strong> ' + escapeHtml(prof.conditions || "-") + '</p>';
    }
    html += '</div>';
    html += '<div style="text-align:right;"><p><strong>ช่วงข้อมูล:</strong> ' + escapeHtml(slice.bounds.label) + '</p>';
    html += '<p>เป้าหมาย: &lt;' + (prof.targetSys || 130) + '/' + (prof.targetDia || 80) + ' mmHg | LDL &lt;' + (prof.targetLdl || 100) + '</p></div>';
    html += '</div>';

    html += '<div class="print-summary-grid">';
    html += '<div class="print-box"><div>ความดันเฉลี่ย (' + slice.stats.count + ' ครั้ง)</div><strong>' + (slice.stats.count ? slice.stats.avgSys + '/' + slice.stats.avgDia + ' mmHg' : '-') + '</strong></div>';
    html += '<div class="print-box"><div>เช้า / เย็น เฉลี่ย</div><strong>' + (slice.stats.morningAvg ? slice.stats.morningAvg.sys + '/' + slice.stats.morningAvg.dia : '-') + ' | ' + (slice.stats.eveningAvg ? slice.stats.eveningAvg.sys + '/' + slice.stats.eveningAvg.dia : '-') + '</strong></div>';
    html += '<div class="print-box"><div>วินัยการกินยา</div><strong>' + (slice.adherence.daysLogged ? slice.adherence.rate + '%' : '-') + '</strong></div>';
    html += '<div class="print-box"><div>LDL ล่าสุด</div><strong>' + (slice.latestLab ? slice.latestLab.ldl + ' mg/dL' : '-') + '</strong></div>';
    html += '</div>';

    if (config.includeMeds) {
      const activeMeds = (data.medRegimen || []).filter(function (m) { return m.active !== false; });
      html += '<p><strong>รายการยาประจำ:</strong> ' + (activeMeds.map(function (m) { return escapeHtml(m.name + " " + m.dose + " (" + m.slot + ")"); }).join(", ") || "-") + '</p>';
    }

    if (config.includeDaily && slice.bpRecords.length) {
      html += '<table class="print-table"><thead><tr><th>วันที่ / เวลา</th><th>ช่วง</th><th>SYS/DIA</th><th>ชีพจร</th><th>ระดับ</th>';
      if (config.includeMeds) html += '<th>ยาวันนั้น</th>';
      html += '<th>อาการ / หมายเหตุ</th></tr></thead><tbody>';
      slice.bpRecords.forEach(function (r) {
        const cls = Medical.classifyBP(r.sys, r.dia);
        const twoSub = r.readings && r.readings.length === 2
          ? '<br><small>2 ครั้ง: ' + r.readings[0].sys + '/' + r.readings[0].dia + ', ' + r.readings[1].sys + '/' + r.readings[1].dia + '</small>'
          : '';
        const note = [r.symptom !== "ปกติ ไม่มีอาการ" ? r.symptom : "", r.note].filter(Boolean).join(" • ") || "-";
        html += '<tr>';
        html += '<td>' + escapeHtml(Medical.formatThaiDate(r.date) + " " + r.time) + '</td>';
        html += '<td>' + escapeHtml(Medical.periodLabel(r.period)) + '</td>';
        html += '<td><strong>' + r.sys + '/' + r.dia + '</strong>' + twoSub + '</td>';
        html += '<td>' + r.pulse + '</td>';
        html += '<td>' + escapeHtml(cls.label) + '</td>';
        if (config.includeMeds) html += '<td>' + escapeHtml(Medical.getDayMedSummaryText(data, r.date)) + '</td>';
        html += '<td>' + escapeHtml(note) + '</td>';
        html += '</tr>';
      });
      html += '</tbody></table>';
    }

    return html;
  }

  global.HealthApp = global.HealthApp || {};
  global.HealthApp.Export = {
    generateLineText: generateLineText,
    renderReportPages: renderReportPages,
    downloadPNGPages: downloadPNGPages,
    downloadPDFPages: downloadPDFPages,
    buildPrintHTML: buildPrintHTML
  };
})(window);
