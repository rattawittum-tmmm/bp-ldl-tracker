(function (global) {
  "use strict";

  function classifyBP(sys, dia) {
    const s = Number(sys);
    const d = Number(dia);
    if (!s || !d) {
      return { key: "neutral", label: "ไม่ระบุ", short: "-", badgeClass: "badge-neutral", color: "#64748b", level: 0 };
    }
    if (s >= 180 || d >= 120) {
      return { key: "crisis", label: "สูงวิกฤต", short: "วิกฤต", badgeClass: "badge-crisis", color: "#7f1d1d", level: 5 };
    }
    if (s >= 140 || d >= 90) {
      return { key: "high2", label: "สูงระดับ 2", short: "สูงมาก", badgeClass: "badge-high2", color: "#dc2626", level: 4 };
    }
    if ((s >= 130 && s <= 139) || (d >= 80 && d <= 89)) {
      return { key: "high1", label: "สูงระดับ 1", short: "สูง 1", badgeClass: "badge-high1", color: "#ea580c", level: 3 };
    }
    if (s >= 120 && s <= 129 && d < 80) {
      return { key: "elevated", label: "ค่อนข้างสูง", short: "ค่อนข้างสูง", badgeClass: "badge-elevated", color: "#ca8a04", level: 2 };
    }
    return { key: "normal", label: "ปกติ", short: "ปกติ", badgeClass: "badge-normal", color: "#16a34a", level: 1 };
  }

  function classifyLDL(ldl, target) {
    const v = Number(ldl);
    const t = Number(target) || 100;
    if (!v) return { label: "-", badgeClass: "badge-neutral", color: "#64748b" };
    if (v >= 190) return { label: "สูงอันตราย", badgeClass: "badge-crisis", color: "#7f1d1d" };
    if (v >= 160) return { label: "สูงมาก", badgeClass: "badge-high2", color: "#dc2626" };
    if (v >= 130) return { label: "สูง", badgeClass: "badge-high1", color: "#ea580c" };
    if (v >= t) return { label: "ค่อนข้างสูง (เกินเป้า)", badgeClass: "badge-elevated", color: "#ca8a04" };
    return { label: "ตามเป้าหมาย (<" + t + ")", badgeClass: "badge-normal", color: "#16a34a" };
  }

  function periodLabel(period) {
    if (period === "morning") return "เช้า";
    if (period === "evening") return "เย็น/ก่อนนอน";
    return "ระหว่างวัน";
  }

  function formatThaiDate(isoDate) {
    if (!isoDate) return "-";
    const parts = isoDate.split("-");
    if (parts.length !== 3) return isoDate;
    const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
    const y = Number(parts[0]) + 543;
    const m = months[Number(parts[1]) - 1] || parts[1];
    const d = Number(parts[2]);
    return d + " " + m + " " + String(y).slice(-2);
  }

  function formatThaiDateFull(isoDate) {
    if (!isoDate) return "-";
    const parts = isoDate.split("-");
    if (parts.length !== 3) return isoDate;
    const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
    const y = Number(parts[0]) + 543;
    const m = months[Number(parts[1]) - 1] || parts[1];
    const d = Number(parts[2]);
    return d + " " + m + " " + y;
  }

  function getDateBounds(rangeVal, customStart, customEnd) {
    const todayStr = global.HealthApp.Storage.formatDateISO(new Date());
    if (rangeVal === "all") {
      return { start: "0000-01-01", end: "9999-12-31", label: "ทั้งหมด" };
    }
    if (rangeVal === "custom") {
      const s = customStart || "0000-01-01";
      const e = customEnd || todayStr;
      return {
        start: s,
        end: e,
        label: formatThaiDate(s) + " – " + formatThaiDate(e)
      };
    }
    const days = Number(rangeVal) || 30;
    const d = new Date();
    d.setDate(d.getDate() - (days - 1));
    const startStr = global.HealthApp.Storage.formatDateISO(d);
    return {
      start: startStr,
      end: todayStr,
      label: days + " วันล่าสุด (" + formatThaiDate(startStr) + " – " + formatThaiDate(todayStr) + ")"
    };
  }

  function sortRecordsDesc(records) {
    return records.slice().sort(function (a, b) {
      const ka = (a.date || "") + " " + (a.time || "00:00");
      const kb = (b.date || "") + " " + (b.time || "00:00");
      return kb.localeCompare(ka);
    });
  }

  function sortRecordsAsc(records) {
    return records.slice().sort(function (a, b) {
      const ka = (a.date || "") + " " + (a.time || "00:00");
      const kb = (b.date || "") + " " + (b.time || "00:00");
      return ka.localeCompare(kb);
    });
  }

  function filterBPRecords(records, bounds, periodFilter) {
    return sortRecordsDesc(records).filter(function (r) {
      if (r.date < bounds.start || r.date > bounds.end) return false;
      if (periodFilter && periodFilter !== "all" && r.period !== periodFilter) return false;
      return true;
    });
  }

  function computeBPStats(records, targetSys, targetDia) {
    if (!records || records.length === 0) {
      return {
        count: 0,
        avgSys: 0,
        avgDia: 0,
        avgPulse: 0,
        maxSys: 0,
        minSys: 0,
        maxDia: 0,
        minDia: 0,
        overTargetCount: 0,
        morningAvg: null,
        eveningAvg: null,
        latest: null
      };
    }
    let sumSys = 0, sumDia = 0, sumPulse = 0;
    let maxSys = -Infinity, minSys = Infinity;
    let maxDia = -Infinity, minDia = Infinity;
    let overTargetCount = 0;
    const morning = [];
    const evening = [];

    const tSys = Number(targetSys) || 130;
    const tDia = Number(targetDia) || 80;

    records.forEach(function (r) {
      const s = Number(r.sys);
      const d = Number(r.dia);
      const p = Number(r.pulse);
      sumSys += s;
      sumDia += d;
      sumPulse += p;
      if (s > maxSys) maxSys = s;
      if (s < minSys) minSys = s;
      if (d > maxDia) maxDia = d;
      if (d < minDia) minDia = d;
      if (s >= tSys || d >= tDia) overTargetCount++;
      if (r.period === "morning") morning.push(r);
      if (r.period === "evening") evening.push(r);
    });

    function avgPair(list) {
      if (!list.length) return null;
      const ss = list.reduce(function (acc, x) { return acc + Number(x.sys); }, 0);
      const dd = list.reduce(function (acc, x) { return acc + Number(x.dia); }, 0);
      return {
        sys: Math.round(ss / list.length),
        dia: Math.round(dd / list.length),
        count: list.length
      };
    }

    const sortedDesc = sortRecordsDesc(records);
    return {
      count: records.length,
      avgSys: Math.round(sumSys / records.length),
      avgDia: Math.round(sumDia / records.length),
      avgPulse: Math.round(sumPulse / records.length),
      maxSys: maxSys,
      minSys: minSys,
      maxDia: maxDia,
      minDia: minDia,
      overTargetCount: overTargetCount,
      morningAvg: avgPair(morning),
      eveningAvg: avgPair(evening),
      latest: sortedDesc[0]
    };
  }

  function computeMedAdherence(data, bounds) {
    const activeMeds = (data.medRegimen || []).filter(function (m) { return m.active !== false; });
    if (activeMeds.length === 0) {
      return { daysLogged: 0, totalScheduled: 0, totalTaken: 0, totalSkipped: 0, rate: 0, byMed: [] };
    }

    const dates = Object.keys(data.medLogs || {}).filter(function (dt) {
      return dt >= bounds.start && dt <= bounds.end;
    }).sort();

    let totalTaken = 0;
    let totalSkipped = 0;
    const perMed = {};
    activeMeds.forEach(function (m) {
      perMed[m.id] = { med: m, taken: 0, skipped: 0, loggedDays: 0 };
    });

    dates.forEach(function (dt) {
      const dayLog = data.medLogs[dt] || {};
      activeMeds.forEach(function (m) {
        const entry = dayLog[m.id];
        if (entry && entry.status === "taken") {
          totalTaken++;
          perMed[m.id].taken++;
          perMed[m.id].loggedDays++;
        } else if (entry && entry.status === "skipped") {
          totalSkipped++;
          perMed[m.id].skipped++;
          perMed[m.id].loggedDays++;
        }
      });
    });

    const totalScheduled = dates.length * activeMeds.length;
    const rate = totalScheduled > 0 ? Math.round((totalTaken / totalScheduled) * 100) : 0;

    return {
      daysLogged: dates.length,
      totalScheduled: totalScheduled,
      totalTaken: totalTaken,
      totalSkipped: totalSkipped,
      rate: rate,
      byMed: Object.keys(perMed).map(function (k) { return perMed[k]; })
    };
  }

  function getDayMedSummaryText(data, dateStr) {
    const activeMeds = (data.medRegimen || []).filter(function (m) { return m.active !== false; });
    const dayLog = (data.medLogs && data.medLogs[dateStr]) || {};
    if (!activeMeds.length) return "-";
    let taken = 0;
    let skipped = 0;
    activeMeds.forEach(function (m) {
      const entry = dayLog[m.id];
      if (entry && entry.status === "taken") taken++;
      else if (entry && entry.status === "skipped") skipped++;
    });
    if (taken === 0 && skipped === 0) return "ยังไม่บันทึก";
    if (taken === activeMeds.length) return "ครบ " + taken + "/" + activeMeds.length;
    return "ทาน " + taken + "/" + activeMeds.length + (skipped ? " (งด " + skipped + ")" : "");
  }

  global.HealthApp = global.HealthApp || {};
  global.HealthApp.Medical = {
    classifyBP: classifyBP,
    classifyLDL: classifyLDL,
    periodLabel: periodLabel,
    formatThaiDate: formatThaiDate,
    formatThaiDateFull: formatThaiDateFull,
    getDateBounds: getDateBounds,
    sortRecordsDesc: sortRecordsDesc,
    sortRecordsAsc: sortRecordsAsc,
    filterBPRecords: filterBPRecords,
    computeBPStats: computeBPStats,
    computeMedAdherence: computeMedAdherence,
    getDayMedSummaryText: getDayMedSummaryText
  };
})(window);
