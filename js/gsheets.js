(function (global) {
  "use strict";

  const GS_CONFIG_KEY = "bp_ldl_tracker_gsheets_v1";

  const DEFAULT_GS_CONFIG = {
    webAppUrl: "https://script.google.com/macros/s/AKfycbycDRuTRL-Mjkeud8c6snYGjF818K1AbNOr0A03TgvHIQfpDqCkEJkiXauYfYJ8LSfjlg/exec",
    secret: "",
    autoSync: true,
    lastSyncedAt: ""
  };

  function loadConfig() {
    try {
      const raw = localStorage.getItem(GS_CONFIG_KEY);
      if (!raw) {
        return Object.assign({}, DEFAULT_GS_CONFIG);
      }
      const parsed = JSON.parse(raw);
      return {
        webAppUrl: String(parsed.webAppUrl || DEFAULT_GS_CONFIG.webAppUrl).trim(),
        secret: String(parsed.secret || DEFAULT_GS_CONFIG.secret).trim(),
        autoSync: parsed.autoSync !== undefined ? Boolean(parsed.autoSync) : DEFAULT_GS_CONFIG.autoSync,
        lastSyncedAt: String(parsed.lastSyncedAt || "")
      };
    } catch (e) {
      return Object.assign({}, DEFAULT_GS_CONFIG);
    }
  }

  function saveConfig(cfg) {
    localStorage.setItem(GS_CONFIG_KEY, JSON.stringify({
      webAppUrl: String(cfg.webAppUrl || "").trim(),
      secret: String(cfg.secret || "").trim(),
      autoSync: Boolean(cfg.autoSync),
      lastSyncedAt: String(cfg.lastSyncedAt || "")
    }));
  }

  function validateUrl(url) {
    const u = String(url || "").trim();
    if (!u) throw new Error("กรุณากรอก Web app URL จาก Google Apps Script");
    if (!/^https:\/\/script\.google\.com\/macros\/s\/.+\/exec/i.test(u)) {
      throw new Error("URL ควรขึ้นต้นด้วย https://script.google.com/macros/s/... และลงท้ายด้วย /exec");
    }
    return u;
  }

  async function parseJsonResponse(res) {
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error("ไม่ได้รับ JSON ตอบกลับ (กรุณาตรวจสอบว่า Deploy แบบ Who has access: Anyone แล้ว)");
    }
  }

  async function testConnection(url, secret) {
    const validUrl = validateUrl(url);
    const qs = "?action=ping&secret=" + encodeURIComponent(secret || "");
    const res = await fetch(validUrl + qs, { method: "GET", redirect: "follow" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await parseJsonResponse(res);
    if (!json.ok) throw new Error(json.error || "เชื่อมต่อไม่สำเร็จ");
    return json;
  }

  async function pushProfileData(url, secret, user, data) {
    const validUrl = validateUrl(url);
    const payload = {
      action: "sync",
      secret: secret || "",
      profileId: user.id,
      profileLabel: user.label,
      data: data
    };
    // Use text/plain to avoid CORS OPTIONS preflight on Google Apps Script
    const res = await fetch(validUrl, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
      redirect: "follow"
    });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await parseJsonResponse(res);
    if (!json.ok) throw new Error(json.error || "บันทึกขึ้น Google Sheets ไม่สำเร็จ");
    return json;
  }

  async function pullProfileData(url, secret, profileId) {
    const validUrl = validateUrl(url);
    const qs = "?action=pull&profileId=" + encodeURIComponent(profileId) + "&secret=" + encodeURIComponent(secret || "");
    const res = await fetch(validUrl + qs, { method: "GET", redirect: "follow" });
    if (!res.ok) throw new Error("HTTP " + res.status);
    const json = await parseJsonResponse(res);
    if (!json.ok) throw new Error(json.error || "ดึงข้อมูลไม่สำเร็จ");
    return json;
  }

  global.HealthApp = global.HealthApp || {};
  global.HealthApp.GSheets = {
    loadConfig: loadConfig,
    saveConfig: saveConfig,
    testConnection: testConnection,
    pushProfileData: pushProfileData,
    pullProfileData: pullProfileData
  };
})(window);
