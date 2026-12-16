(function (global) {
  "use strict";

  const FONT_FAMILY = '"Sarabun", "Leelawadee UI", "Tahoma", sans-serif';

  function getChartPalette(forceLight) {
    const isDark = !forceLight && document.documentElement.getAttribute("data-theme") === "dark";
    return isDark
      ? {
          bg: "#111b2e",
          emptyBg: "#172338",
          grid: "#23324d",
          axisText: "#94a3b8",
          labelText: "#cbd5e1",
          legendText: "#e2e8f0",
          pointFill: "#111b2e",
          band: "rgba(16, 185, 129, 0.14)"
        }
      : {
          bg: "#ffffff",
          emptyBg: "#f8fafc",
          grid: "#e2e8f0",
          axisText: "#64748b",
          labelText: "#475569",
          legendText: "#334155",
          pointFill: "#ffffff",
          band: "rgba(16, 185, 129, 0.08)"
        };
  }

  function drawEmptyChart(ctx, w, h, message, forceLight) {
    const pal = getChartPalette(forceLight);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = pal.emptyBg;
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = pal.grid;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
    ctx.fillStyle = pal.axisText;
    ctx.font = "600 15px " + FONT_FAMILY;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(message, w / 2, h / 2);
  }

  function drawBPTrendChart(canvas, records, options) {
    if (!canvas) return;
    const opts = options || {};
    const pal = getChartPalette(opts.forceLight);
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;

    const Medical = global.HealthApp.Medical;
    const asc = Medical.sortRecordsAsc(records || []);

    if (asc.length === 0) {
      drawEmptyChart(ctx, w, h, "ยังไม่มีข้อมูลความดันโลหิตในช่วงเวลานี้", opts.forceLight);
      return;
    }

    // Cap points visually if very dense, keeping last 60 readings for readability
    const data = asc.length > 60 ? asc.slice(asc.length - 60) : asc;

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = opts.bg || pal.bg;
    ctx.fillRect(0, 0, w, h);

    const pad = { top: 34, right: 24, bottom: 44, left: 48 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;

    const vals = [];
    data.forEach(function (r) {
      vals.push(Number(r.sys), Number(r.dia), Number(r.pulse));
    });
    const minVal = Math.max(40, Math.floor((Math.min.apply(null, vals) - 10) / 10) * 10);
    const maxVal = Math.min(240, Math.ceil((Math.max.apply(null, vals) + 12) / 10) * 10);
    const span = Math.max(40, maxVal - minVal);

    function yPos(v) {
      return pad.top + ch - ((v - minVal) / span) * ch;
    }

    function xPos(idx) {
      if (data.length === 1) return pad.left + cw / 2;
      return pad.left + (idx / (data.length - 1)) * cw;
    }

    // Target normal shaded band (DIA 80 to SYS 120/130)
    const tSys = Number(opts.targetSys) || 130;
    const tDia = Number(opts.targetDia) || 80;
    if (tSys <= maxVal && tDia >= minVal) {
      const yTop = yPos(Math.min(maxVal, tSys));
      const yBot = yPos(Math.max(minVal, tDia));
      ctx.fillStyle = pal.band;
      ctx.fillRect(pad.left, yTop, cw, Math.max(0, yBot - yTop));
    }

    // Grid lines
    ctx.lineWidth = 1;
    ctx.font = "12px " + FONT_FAMILY;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const step = span > 100 ? 20 : 10;
    for (let v = Math.ceil(minVal / step) * step; v <= maxVal; v += step) {
      const y = yPos(v);
      ctx.strokeStyle = pal.grid;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();

      ctx.fillStyle = pal.axisText;
      ctx.fillText(String(v), pad.left - 8, y);
    }

    // Reference dashed lines: 140 & 90
    function drawRefLine(val, color, label) {
      if (val < minVal || val > maxVal) return;
      const y = yPos(val);
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = color;
      ctx.font = "600 11px " + FONT_FAMILY;
      ctx.textAlign = "left";
      ctx.fillText(label, pad.left + 4, y - 7);
    }

    drawRefLine(140, "rgba(220, 38, 38, 0.65)", "เกณฑ์สูง 140");
    drawRefLine(90, "rgba(234, 88, 12, 0.65)", "เกณฑ์สูง 90");

    // Draw series helper
    function drawSeries(getter, color, lineWidth, dashed) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      if (dashed) ctx.setLineDash([4, 3]);
      ctx.beginPath();
      data.forEach(function (r, idx) {
        const x = xPos(idx);
        const y = yPos(getter(r));
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.restore();

      // Points
      data.forEach(function (r, idx) {
        const x = xPos(idx);
        const y = yPos(getter(r));
        ctx.fillStyle = pal.pointFill;
        ctx.beginPath();
        ctx.arc(x, y, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.stroke();
      });
    }

    drawSeries(function (r) { return Number(r.pulse); }, "#10b981", 1.8, true);
    drawSeries(function (r) { return Number(r.dia); }, "#0284c7", 2.4, false);
    drawSeries(function (r) { return Number(r.sys); }, "#dc2626", 2.6, false);

    // X-axis labels
    ctx.fillStyle = pal.labelText;
    ctx.font = "11px " + FONT_FAMILY;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const maxLabels = Math.min(data.length, 7);
    for (let i = 0; i < maxLabels; i++) {
      const idx = maxLabels === 1 ? 0 : Math.round((i / (maxLabels - 1)) * (data.length - 1));
      const r = data[idx];
      const lbl = Medical.formatThaiDate(r.date).replace(/ \d{2}$/, "") + (r.period === "morning" ? " (ช)" : r.period === "evening" ? " (ย)" : "");
      ctx.fillText(lbl, xPos(idx), h - pad.bottom + 10);
    }

    // Legend at top
    const legends = [
      { label: "ตัวบน (SYS)", color: "#dc2626" },
      { label: "ตัวล่าง (DIA)", color: "#0284c7" },
      { label: "ชีพจร (Pulse)", color: "#10b981" }
    ];
    let lx = pad.left;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "600 12px " + FONT_FAMILY;
    legends.forEach(function (item) {
      ctx.fillStyle = item.color;
      ctx.fillRect(lx, 12, 12, 4);
      ctx.fillStyle = pal.legendText;
      ctx.fillText(item.label, lx + 17, 14);
      lx += ctx.measureText(item.label).width + 34;
    });
  }

  function drawLDLTrendChart(canvas, labRecords, targetLdl) {
    if (!canvas) return;
    const pal = getChartPalette(false);
    const ctx = canvas.getContext("2d");
    const w = canvas.width;
    const h = canvas.height;
    const Medical = global.HealthApp.Medical;

    const data = (labRecords || []).slice().sort(function (a, b) {
      return (a.date || "").localeCompare(b.date || "");
    });

    if (data.length === 0) {
      drawEmptyChart(ctx, w, h, "ยังไม่มีผลตรวจไขมันในเลือด (เพิ่มได้ที่แท็บ ผล LDL)", false);
      return;
    }

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, w, h);

    const pad = { top: 34, right: 24, bottom: 44, left: 48 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;

    const vals = [];
    data.forEach(function (r) {
      if (r.ldl) vals.push(Number(r.ldl));
      if (r.tc) vals.push(Number(r.tc));
      if (r.hdl) vals.push(Number(r.hdl));
    });
    const tLdl = Number(targetLdl) || 100;
    vals.push(tLdl);

    const minVal = Math.max(0, Math.floor((Math.min.apply(null, vals) - 15) / 20) * 20);
    const maxVal = Math.ceil((Math.max.apply(null, vals) + 20) / 20) * 20;
    const span = Math.max(40, maxVal - minVal);

    function yPos(v) {
      return pad.top + ch - ((v - minVal) / span) * ch;
    }
    function xPos(idx) {
      if (data.length === 1) return pad.left + cw / 2;
      return pad.left + (idx / (data.length - 1)) * cw;
    }

    // Grid
    ctx.lineWidth = 1;
    ctx.font = "12px " + FONT_FAMILY;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    const step = span > 160 ? 40 : 20;
    for (let v = Math.ceil(minVal / step) * step; v <= maxVal; v += step) {
      const y = yPos(v);
      ctx.strokeStyle = pal.grid;
      ctx.beginPath();
      ctx.moveTo(pad.left, y);
      ctx.lineTo(w - pad.right, y);
      ctx.stroke();
      ctx.fillStyle = pal.axisText;
      ctx.fillText(String(v), pad.left - 8, y);
    }

    // Target LDL line
    const yTarget = yPos(tLdl);
    ctx.save();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = "#16a34a";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pad.left, yTarget);
    ctx.lineTo(w - pad.right, yTarget);
    ctx.stroke();
    ctx.restore();
    ctx.fillStyle = "#16a34a";
    ctx.font = "600 11px " + FONT_FAMILY;
    ctx.textAlign = "left";
    ctx.fillText("เป้าหมาย LDL < " + tLdl, pad.left + 4, yTarget - 7);

    function drawOptionalSeries(field, color) {
      const pts = [];
      data.forEach(function (r, idx) {
        if (r[field]) pts.push({ idx: idx, val: Number(r[field]) });
      });
      if (!pts.length) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      pts.forEach(function (p, i) {
        const x = xPos(p.idx);
        const y = yPos(p.val);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();

      pts.forEach(function (p) {
        const x = xPos(p.idx);
        const y = yPos(p.val);
        ctx.fillStyle = pal.pointFill;
        ctx.beginPath();
        ctx.arc(x, y, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.2;
        ctx.stroke();

        ctx.fillStyle = color;
        ctx.font = "700 11px " + FONT_FAMILY;
        ctx.textAlign = "center";
        ctx.fillText(String(p.val), x, y - 12);
      });
    }

    drawOptionalSeries("tc", "#6366f1");
    drawOptionalSeries("ldl", "#ea580c");
    drawOptionalSeries("hdl", "#0d9488");

    // X-axis dates
    ctx.fillStyle = pal.labelText;
    ctx.font = "11px " + FONT_FAMILY;
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    data.forEach(function (r, idx) {
      ctx.fillText(Medical.formatThaiDate(r.date), xPos(idx), h - pad.bottom + 10);
    });

    // Legend
    const legends = [
      { label: "LDL-C (ไขมันเลว)", color: "#ea580c" },
      { label: "Total Chol.", color: "#6366f1" },
      { label: "HDL-C (ไขมันดี)", color: "#0d9488" }
    ];
    let lx = pad.left;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = "600 12px " + FONT_FAMILY;
    legends.forEach(function (item) {
      ctx.fillStyle = item.color;
      ctx.fillRect(lx, 12, 12, 4);
      ctx.fillStyle = pal.legendText;
      ctx.fillText(item.label, lx + 17, 14);
      lx += ctx.measureText(item.label).width + 30;
    });
  }

  global.HealthApp = global.HealthApp || {};
  global.HealthApp.Charts = {
    drawBPTrendChart: drawBPTrendChart,
    drawLDLTrendChart: drawLDLTrendChart
  };
})(window);
