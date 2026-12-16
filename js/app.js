(function (global) {
  "use strict";

  const Storage = global.HealthApp.Storage;
  const Medical = global.HealthApp.Medical;
  const Charts = global.HealthApp.Charts;
  const Exporter = global.HealthApp.Export;
  const GSheets = global.HealthApp.GSheets;

  let store = Storage.loadStore();
  let appData = Storage.getActiveUser(store).data;
  let currentExportPages = [];
  let pendingSwitchUserId = null;
  let gsAutoSyncTimer = null;
  let gsAutoPullInFlight = false;
  let gsLocalSaveVersion = 0;
  const unlockedUserIds = {};

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function nowTimeStr() {
    const d = new Date();
    return pad2(d.getHours()) + ":" + pad2(d.getMinutes());
  }

  function showToast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(function () {
      el.classList.add("hidden");
    }, 2600);
  }

  function saveAndRefresh() {
    gsLocalSaveVersion++;
    Storage.saveData(appData);
    store = Storage.loadStore();
    renderProfileSwitcher();
    renderAll();
    scheduleAutoSyncToSheets();
  }

  // ==================== THEME (DARK / LIGHT) ====================
  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    Storage.setThemePref(theme);
    const btn = $("btn-theme-toggle");
    if (btn) {
      btn.textContent = theme === "dark" ? "☀️ โหมดสว่าง" : "🌙 โหมดมืด";
    }
    if ($("tab-history") && $("tab-history").classList.contains("active")) {
      renderHistoryTab();
    }
  }

  function initThemeToggle() {
    applyTheme(Storage.getThemePref());
    $("btn-theme-toggle").addEventListener("click", function () {
      const cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
      applyTheme(cur === "dark" ? "light" : "dark");
    });
  }

  // ==================== MULTI-PROFILE & PIN LOCK ====================
  function renderProfileSwitcher() {
    const sel = $("profile-switcher");
    if (!sel) return;
    const users = Storage.getUsersList(store);
    sel.innerHTML = users.map(function (u) {
      const lockIcon = u.hasPin ? " 🔒" : "";
      return '<option value="' + escapeHtml(u.id) + '"' + (u.id === store.activeUserId ? " selected" : "") + '>' + escapeHtml(u.label) + lockIcon + '</option>';
    }).join("");
  }

  function syncLockVisibility() {
    const active = Storage.getActiveUser(store);
    const isLocked = Boolean(active && active.pin && !unlockedUserIds[active.id]);
    const main = document.querySelector(".main-content");
    if (main) main.style.visibility = isLocked ? "hidden" : "visible";
  }

  function completeUserSwitch(targetUserId) {
    store.activeUserId = targetUserId;
    Storage.saveStore(store);
    appData = Storage.getActiveUser(store).data;
    unlockedUserIds[targetUserId] = true;
    syncLockVisibility();
    resetBPForm();
    resetMedForm();
    resetLabForm();
    renderProfileSwitcher();
    renderAll();
    showToast("สลับไปที่โปรไฟล์: " + Storage.getActiveUser(store).label);
    autoPullFromSheets(true);
  }

  function requestSwitchUser(targetUserId) {
    const target = store.users[targetUserId];
    if (!target) return;
    if (target.pin && !unlockedUserIds[targetUserId]) {
      pendingSwitchUserId = targetUserId;
      $("pin-modal-desc").textContent = 'โปรไฟล์ "' + target.label + '" ถูกล็อกด้วยรหัส PIN';
      $("pin-unlock-input").value = "";
      $("pin-error-msg").classList.add("hidden");
      $("pin-modal").classList.remove("hidden");
      setTimeout(function () { $("pin-unlock-input").focus(); }, 50);
      return;
    }
    completeUserSwitch(targetUserId);
  }

  function renderProfileModalList() {
    const container = $("profiles-list-container");
    const users = Storage.getUsersList(store);
    container.innerHTML = users.map(function (u) {
      const isActive = u.id === store.activeUserId;
      return (
        '<div class="profile-list-item ' + (isActive ? "active-user" : "") + '" data-prof-row="' + u.id + '">' +
          '<div style="flex:1;">' +
            '<strong>' + escapeHtml(u.label) + '</strong> ' +
            (isActive ? '<span class="badge badge-info">กำลังใช้งาน</span>' : '') +
            (u.hasPin ? ' <span class="badge badge-neutral">🔒 PIN</span>' : '') +
            '<div class="muted-text">บันทึกความดัน ' + u.bpCount + ' ครั้ง</div>' +
            '<div class="hidden" data-prof-edit-box="' + u.id + '" style="margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;">' +
              '<input type="text" data-edit-label="' + u.id + '" value="' + escapeHtml(u.label) + '" placeholder="ชื่อโปรไฟล์" style="flex:1;min-width:120px;padding:5px 8px;font-size:0.86rem;" />' +
              '<input type="password" inputmode="numeric" maxlength="6" data-edit-pin="' + u.id + '" value="' + escapeHtml(store.users[u.id].pin || "") + '" placeholder="PIN (ว่าง=ไม่ล็อก)" style="width:130px;padding:5px 8px;font-size:0.86rem;" />' +
              '<button type="button" class="btn btn-primary btn-sm" data-save-prof="' + u.id + '">บันทึก</button>' +
            '</div>' +
          '</div>' +
          '<div style="display:flex;gap:5px;flex-wrap:wrap;">' +
            (!isActive ? '<button type="button" class="btn btn-outline btn-sm" data-switch-prof="' + u.id + '">สลับ</button>' : '') +
            '<button type="button" class="icon-btn" data-toggle-edit-prof="' + u.id + '" title="แก้ไขชื่อ / PIN">✏️ / 🔑</button>' +
            (users.length > 1 ? '<button type="button" class="icon-btn" data-del-prof="' + u.id + '" title="ลบโปรไฟล์">🗑️</button>' : '') +
          '</div>' +
        '</div>'
      );
    }).join("");

    container.querySelectorAll("[data-switch-prof]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        $("profile-modal").classList.add("hidden");
        requestSwitchUser(btn.getAttribute("data-switch-prof"));
      });
    });

    container.querySelectorAll("[data-toggle-edit-prof]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-toggle-edit-prof");
        const box = container.querySelector('[data-prof-edit-box="' + id + '"]');
        if (box) box.classList.toggle("hidden");
      });
    });

    container.querySelectorAll("[data-save-prof]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-save-prof");
        const newLabel = container.querySelector('[data-edit-label="' + id + '"]').value;
        const newPin = container.querySelector('[data-edit-pin="' + id + '"]').value;
        Storage.updateUserMeta(store, id, { label: newLabel, pin: newPin });
        if (!newPin.trim()) unlockedUserIds[id] = true;
        renderProfileSwitcher();
        renderProfileModalList();
        showToast("อัปเดตโปรไฟล์และรหัส PIN แล้ว");
      });
    });

    container.querySelectorAll("[data-del-prof]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-del-prof");
        const u = store.users[id];
        if (!u) return;
        if (!confirm('ต้องการลบโปรไฟล์ "' + u.label + '" และข้อมูลทั้งหมดของคนนี้ใช่หรือไม่?')) return;
        if (Storage.deleteUser(store, id)) {
          appData = Storage.getActiveUser(store).data;
          renderProfileSwitcher();
          renderProfileModalList();
          renderAll();
          showToast("ลบโปรไฟล์เรียบร้อย");
        }
      });
    });
  }

  function initProfilesAndPin() {
    renderProfileSwitcher();

    // If active user on boot has PIN, require unlock on initial load
    const initialUser = Storage.getActiveUser(store);
    if (initialUser && initialUser.pin) {
      unlockedUserIds[initialUser.id] = false;
      pendingSwitchUserId = initialUser.id;
      $("pin-modal-desc").textContent = 'กรุณากรอกรหัส PIN เพื่อเปิดข้อมูลของ "' + initialUser.label + '"';
      $("pin-modal").classList.remove("hidden");
    } else if (initialUser) {
      unlockedUserIds[initialUser.id] = true;
    }
    syncLockVisibility();

    $("profile-switcher").addEventListener("change", function (e) {
      const targetId = e.target.value;
      // Revert select visually until unlocked if PIN protected
      if (store.users[targetId] && store.users[targetId].pin && !unlockedUserIds[targetId]) {
        e.target.value = store.activeUserId;
      }
      requestSwitchUser(targetId);
    });

    $("btn-manage-profiles").addEventListener("click", function () {
      renderProfileModalList();
      $("profile-modal").classList.remove("hidden");
    });

    $("btn-close-profile-modal").addEventListener("click", function () {
      $("profile-modal").classList.add("hidden");
    });

    $("profile-modal").addEventListener("click", function (e) {
      if (e.target === $("profile-modal")) $("profile-modal").classList.add("hidden");
    });

    $("new-profile-form").addEventListener("submit", function (e) {
      e.preventDefault();
      const label = $("new-user-label").value.trim();
      const pin = $("new-user-pin").value.trim();
      const created = Storage.createUser(store, label, pin);
      unlockedUserIds[created.id] = true;
      $("new-user-label").value = "";
      $("new-user-pin").value = "";
      $("profile-modal").classList.add("hidden");
      completeUserSwitch(created.id);
    });

    function closePinModal() {
      $("pin-modal").classList.add("hidden");
      pendingSwitchUserId = null;
      renderProfileSwitcher();
    }

    $("btn-close-pin-modal").addEventListener("click", closePinModal);
    $("btn-cancel-pin").addEventListener("click", closePinModal);

    $("pin-unlock-form").addEventListener("submit", function (e) {
      e.preventDefault();
      const entered = $("pin-unlock-input").value.trim();
      const target = store.users[pendingSwitchUserId];
      if (!target) {
        closePinModal();
        return;
      }
      if (entered === target.pin) {
        const uid = pendingSwitchUserId;
        pendingSwitchUserId = null;
        $("pin-modal").classList.add("hidden");
        completeUserSwitch(uid);
      } else {
        $("pin-error-msg").classList.remove("hidden");
        $("pin-unlock-input").select();
      }
    });
  }

  // ==================== TAB SWITCHING ====================
  function switchTab(tabName) {
    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      const active = btn.getAttribute("data-tab") === tabName;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", active ? "true" : "false");
    });
    document.querySelectorAll(".tab-panel").forEach(function (panel) {
      panel.classList.toggle("active", panel.id === "tab-" + tabName);
    });

    if (tabName === "history") renderHistoryTab();
    if (tabName === "export") renderExportTab();
  }

  function initTabs() {
    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        switchTab(btn.getAttribute("data-tab"));
      });
    });
    document.querySelectorAll("[data-goto-tab]").forEach(function (el) {
      el.addEventListener("click", function () {
        switchTab(el.getAttribute("data-goto-tab"));
      });
    });
    $("btn-quick-export").addEventListener("click", function () {
      switchTab("export");
    });
  }

  // ==================== TAB 1: BLOOD PRESSURE ====================
  let bpTimerInterval = null;
  let bpTimerRemaining = 60;
  let bpTimerEndAt = 0;

  function playTimerChime() {
    try {
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      [523.25, 659.25, 783.99].forEach(function (freq, idx) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.08, ctx.currentTime + idx * 0.14);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + idx * 0.14 + 0.32);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + idx * 0.14);
        osc.stop(ctx.currentTime + idx * 0.14 + 0.34);
      });
    } catch (e) {
      // Audio playback blocked or unavailable
    }
  }

  function formatTimerClock(sec) {
    const s = Math.max(0, Math.ceil(sec));
    return pad2(Math.floor(s / 60)) + ":" + pad2(s % 60);
  }

  function resetBPTimer() {
    clearInterval(bpTimerInterval);
    bpTimerInterval = null;
    bpTimerRemaining = 60;
    bpTimerEndAt = 0;
    $("bp-timer-display").textContent = "01:00";
    $("bp-timer-status").textContent = "กดเริ่มจับเวลาหลังวัดครั้งที่ 1 เสร็จ";
    $("bp-timer-bar").classList.remove("done");
    $("bp-r2-block").classList.remove("ready-highlight");
    $("btn-bp-timer-start").textContent = "▶️ เริ่มนับ 1 นาที";
    $("btn-bp-timer-reset").classList.add("hidden");
  }

  function toggleBPTimer() {
    if (bpTimerInterval) {
      // Pause
      bpTimerRemaining = Math.max(1, Math.ceil((bpTimerEndAt - Date.now()) / 1000));
      clearInterval(bpTimerInterval);
      bpTimerInterval = null;
      $("btn-bp-timer-start").textContent = "▶️ นับต่อ";
      $("bp-timer-status").textContent = "หยุดชั่วคราว (เหลือ " + bpTimerRemaining + " วินาที)";
      return;
    }

    if (bpTimerRemaining <= 0) bpTimerRemaining = 60;
    bpTimerEndAt = Date.now() + bpTimerRemaining * 1000;
    $("bp-timer-bar").classList.remove("done");
    $("bp-r2-block").classList.remove("ready-highlight");
    $("btn-bp-timer-start").textContent = "⏸️ พัก";
    $("btn-bp-timer-reset").classList.remove("hidden");
    $("bp-timer-status").textContent = "กำลังพักแขน 1 นาที ก่อนวัดครั้งที่ 2...";

    bpTimerInterval = setInterval(function () {
      const rem = (bpTimerEndAt - Date.now()) / 1000;
      if (rem <= 0) {
        clearInterval(bpTimerInterval);
        bpTimerInterval = null;
        bpTimerRemaining = 0;
        $("bp-timer-display").textContent = "00:00";
        $("bp-timer-status").textContent = "✅ ครบ 1 นาทีแล้ว! วัดครั้งที่ 2 ได้เลย";
        $("bp-timer-bar").classList.add("done");
        $("bp-r2-block").classList.add("ready-highlight");
        $("btn-bp-timer-start").textContent = "🔄 นับใหม่ 1 นาที";
        playTimerChime();
        showToast("⏰ ครบ 1 นาทีแล้ว! กรุณาวัดความดันครั้งที่ 2");
        if (!$("bp-sys-2").value) $("bp-sys-2").focus();
      } else {
        bpTimerRemaining = Math.ceil(rem);
        $("bp-timer-display").textContent = formatTimerClock(rem);
      }
    }, 250);
  }

  function setBPMode(mode) {
    const isDouble = mode !== "single";
    $("bp-mode").value = isDouble ? "double" : "single";
    document.querySelectorAll("#bp-mode-group .seg-btn").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-mode") === (isDouble ? "double" : "single"));
    });
    $("bp-double-section").classList.toggle("hidden", !isDouble);
    $("bp-r1-title").textContent = isDouble ? "🩺 ค่าที่วัดได้ — ครั้งที่ 1" : "🩺 ค่าที่วัดได้";
    $("bp-sys-2").required = isDouble;
    $("bp-dia-2").required = isDouble;
    $("bp-pulse-2").required = isDouble;
    if (!isDouble) resetBPTimer();
  }

  function initBPForm() {
    const today = Storage.formatDateISO(new Date());
    $("bp-date").value = today;
    $("bp-time").value = nowTimeStr();

    // Auto-select period based on current hour
    const hr = new Date().getHours();
    const autoPeriod = hr < 12 ? "morning" : hr >= 17 ? "evening" : "other";
    setBPPeriod(autoPeriod);
    setBPMode("double");

    document.querySelectorAll("#bp-period-group .seg-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setBPPeriod(btn.getAttribute("data-period"));
      });
    });

    document.querySelectorAll("#bp-mode-group .seg-btn").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setBPMode(btn.getAttribute("data-mode"));
        updateLiveBPFeedback();
      });
    });

    $("btn-bp-timer-start").addEventListener("click", toggleBPTimer);
    $("btn-bp-timer-reset").addEventListener("click", resetBPTimer);

    function updateReadingBadge(badgeId, sys, dia) {
      const el = $(badgeId);
      if (!el) return;
      if (!sys || !dia) {
        el.className = "badge badge-neutral";
        el.textContent = "-";
        return;
      }
      const cls = Medical.classifyBP(sys, dia);
      el.className = "badge " + cls.badgeClass;
      el.textContent = cls.short;
    }

    function updateLiveBPFeedback() {
      const isDouble = $("bp-mode").value === "double";
      const s1 = Number($("bp-sys").value);
      const d1 = Number($("bp-dia").value);
      const p1 = Number($("bp-pulse").value);
      const s2 = Number($("bp-sys-2").value);
      const d2 = Number($("bp-dia-2").value);
      const p2 = Number($("bp-pulse-2").value);

      updateReadingBadge("bp-r1-badge", s1, d1);
      updateReadingBadge("bp-r2-badge", s2, d2);

      const badge = $("bp-live-badge");
      const alertBox = $("bp-alert-box");
      const avgBox = $("bp-avg-preview");

      let evalSys = s1;
      let evalDia = d1;

      if (isDouble && s1 && d1 && s2 && d2) {
        evalSys = Math.round((s1 + s2) / 2);
        evalDia = Math.round((d1 + d2) / 2);
        const avgPulse = p1 && p2 ? Math.round((p1 + p2) / 2) : (p1 || p2 || "-");
        const avgCls = Medical.classifyBP(evalSys, evalDia);
        $("bp-avg-text").innerHTML = evalSys + "/" + evalDia + ' mmHg <small style="font-weight:600;">(ชีพจร ' + avgPulse + ')</small> <span class="badge ' + avgCls.badgeClass + '">' + avgCls.label + '</span>';
        const diffSys = Math.abs(s1 - s2);
        const diffDia = Math.abs(d1 - d2);
        $("bp-avg-diff").textContent = diffSys >= 10 || diffDia >= 10
          ? "⚠️ ครั้งที่ 1 และ 2 ต่างกัน " + diffSys + "/" + diffDia + " mmHg (หากไม่แน่ใจควรพัก 1 นาทีแล้ววัดซ้ำ)"
          : "ต่างกัน " + diffSys + "/" + diffDia + " mmHg (ค่าเสถียรดี)";
        avgBox.classList.remove("hidden");
      } else {
        avgBox.classList.add("hidden");
      }

      if (!evalSys || !evalDia) {
        badge.className = "badge badge-neutral";
        badge.textContent = "กรอกค่าเพื่อประเมินระดับ";
        alertBox.classList.add("hidden");
        return;
      }

      const cls = Medical.classifyBP(evalSys, evalDia);
      badge.className = "badge " + cls.badgeClass;
      badge.textContent = (isDouble && s2 && d2 ? "เฉลี่ย: " : "") + cls.label;

      if (cls.key === "crisis") {
        alertBox.className = "alert-box danger";
        alertBox.textContent = "⚠️ ความดันสูงระดับวิกฤต (≥180/120) ควรนั่งพัก 5 นาทีแล้ววัดซ้ำ หากยังสูงหรือมีอาการแน่นหน้าอก/อ่อนแรง/ตาพร่า ควรพบแพทย์ทันที";
        alertBox.classList.remove("hidden");
      } else if (cls.key === "high2") {
        alertBox.className = "alert-box warn";
        alertBox.textContent = "⚠️ ความดันสูงระดับ 2 (≥140/90) แนะนำบันทึกอาการและนำประวัติปรึกษาแพทย์";
        alertBox.classList.remove("hidden");
      } else {
        alertBox.classList.add("hidden");
      }
    }

    ["bp-sys", "bp-dia", "bp-pulse", "bp-sys-2", "bp-dia-2", "bp-pulse-2"].forEach(function (id) {
      $(id).addEventListener("input", updateLiveBPFeedback);
    });
    initBPForm._refreshFeedback = updateLiveBPFeedback;

    $("bp-form").addEventListener("submit", function (e) {
      e.preventDefault();
      const editId = $("bp-edit-id").value;
      const isDouble = $("bp-mode").value === "double";

      const r1 = {
        sys: Number($("bp-sys").value),
        dia: Number($("bp-dia").value),
        pulse: Number($("bp-pulse").value)
      };

      let finalSys = r1.sys;
      let finalDia = r1.dia;
      let finalPulse = r1.pulse;
      let readings = [r1];

      if (isDouble) {
        const r2 = {
          sys: Number($("bp-sys-2").value),
          dia: Number($("bp-dia-2").value),
          pulse: Number($("bp-pulse-2").value)
        };
        readings = [r1, r2];
        finalSys = Math.round((r1.sys + r2.sys) / 2);
        finalDia = Math.round((r1.dia + r2.dia) / 2);
        finalPulse = Math.round((r1.pulse + r2.pulse) / 2);
      }

      const entry = {
        id: editId || "bp-" + Date.now(),
        date: $("bp-date").value,
        time: $("bp-time").value,
        period: $("bp-period").value,
        sys: finalSys,
        dia: finalDia,
        pulse: finalPulse,
        measureCount: readings.length,
        intervalSec: isDouble ? 60 : 0,
        readings: readings,
        arm: $("bp-arm").value,
        symptom: $("bp-symptom").value,
        note: $("bp-note").value.trim()
      };

      if (editId) {
        const idx = appData.bpRecords.findIndex(function (r) { return r.id === editId; });
        if (idx !== -1) appData.bpRecords[idx] = entry;
        showToast("แก้ไขบันทึกความดันเรียบร้อย");
      } else {
        appData.bpRecords.push(entry);
        showToast(isDouble ? "บันทึกค่าเฉลี่ยจาก 2 ครั้ง (" + finalSys + "/" + finalDia + ") เรียบร้อย" : "บันทึกความดันโลหิตเรียบร้อย");
      }

      resetBPForm();
      saveAndRefresh();
    });

    $("bp-cancel-edit").addEventListener("click", resetBPForm);
  }

  function setBPPeriod(period) {
    $("bp-period").value = period;
    document.querySelectorAll("#bp-period-group .seg-btn").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-period") === period);
    });
  }

  function resetBPForm() {
    $("bp-edit-id").value = "";
    $("bp-sys").value = "";
    $("bp-dia").value = "";
    $("bp-pulse").value = "";
    $("bp-sys-2").value = "";
    $("bp-dia-2").value = "";
    $("bp-pulse-2").value = "";
    $("bp-note").value = "";
    $("bp-symptom").value = "ปกติ ไม่มีอาการ";
    $("bp-date").value = Storage.formatDateISO(new Date());
    $("bp-time").value = nowTimeStr();
    $("bp-submit-btn").textContent = "💾 บันทึกค่าความดัน";
    $("bp-cancel-edit").classList.add("hidden");
    $("bp-live-badge").className = "badge badge-neutral";
    $("bp-live-badge").textContent = "กรอกค่าเพื่อประเมินระดับ";
    $("bp-alert-box").classList.add("hidden");
    $("bp-avg-preview").classList.add("hidden");
    $("bp-r1-badge").className = "badge badge-neutral";
    $("bp-r1-badge").textContent = "-";
    $("bp-r2-badge").className = "badge badge-neutral";
    $("bp-r2-badge").textContent = "-";
    resetBPTimer();
  }

  function startEditBP(id) {
    const rec = appData.bpRecords.find(function (r) { return r.id === id; });
    if (!rec) return;
    switchTab("bp");
    $("bp-edit-id").value = rec.id;
    $("bp-date").value = rec.date;
    $("bp-time").value = rec.time;
    setBPPeriod(rec.period);

    if (rec.readings && rec.readings.length === 2) {
      setBPMode("double");
      $("bp-sys").value = rec.readings[0].sys;
      $("bp-dia").value = rec.readings[0].dia;
      $("bp-pulse").value = rec.readings[0].pulse;
      $("bp-sys-2").value = rec.readings[1].sys;
      $("bp-dia-2").value = rec.readings[1].dia;
      $("bp-pulse-2").value = rec.readings[1].pulse;
    } else {
      setBPMode("single");
      $("bp-sys").value = rec.sys;
      $("bp-dia").value = rec.dia;
      $("bp-pulse").value = rec.pulse;
      $("bp-sys-2").value = "";
      $("bp-dia-2").value = "";
      $("bp-pulse-2").value = "";
    }

    $("bp-arm").value = rec.arm || "แขนซ้าย (นั่งพัก 5 นาที)";
    $("bp-symptom").value = rec.symptom || "ปกติ ไม่มีอาการ";
    $("bp-note").value = rec.note || "";
    $("bp-submit-btn").textContent = "✅ บันทึกการแก้ไข";
    $("bp-cancel-edit").classList.remove("hidden");
    if (initBPForm._refreshFeedback) initBPForm._refreshFeedback();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function deleteBPRecord(id) {
    if (!confirm("ต้องการลบรายการวัดความดันนี้ใช่หรือไม่?")) return;
    appData.bpRecords = appData.bpRecords.filter(function (r) { return r.id !== id; });
    saveAndRefresh();
    showToast("ลบรายการความดันแล้ว");
  }

  function renderBPOverview() {
    const prof = appData.profile;
    $("bp-target-display").textContent = "เป้าหมาย: < " + (prof.targetSys || 130) + "/" + (prof.targetDia || 80);

    const bounds7 = Medical.getDateBounds("7");
    const recs7 = Medical.filterBPRecords(appData.bpRecords, bounds7, "all");
    const stats7 = Medical.computeBPStats(recs7, prof.targetSys, prof.targetDia);
    const sortedAll = Medical.sortRecordsDesc(appData.bpRecords);
    const latest = sortedAll[0];
    const latestLab = (appData.labRecords || []).slice().sort(function (a, b) {
      return (b.date || "").localeCompare(a.date || "");
    })[0];

    const todayStr = Storage.formatDateISO(new Date());
    const todayMedSummary = Medical.getDayMedSummaryText(appData, todayStr);

    const latestCls = latest ? Medical.classifyBP(latest.sys, latest.dia) : null;
    const avgCls = stats7.count ? Medical.classifyBP(stats7.avgSys, stats7.avgDia) : null;

    $("bp-overview-kpis").innerHTML =
      '<div class="kpi-box">' +
        '<div class="kpi-label">วัดล่าสุด</div>' +
        '<div class="kpi-value">' + (latest ? latest.sys + "/" + latest.dia : "-") + '</div>' +
        '<div class="kpi-sub">' + (latest ? Medical.formatThaiDate(latest.date) + " " + latest.time + ' • <span class="badge ' + latestCls.badgeClass + '">' + latestCls.short + '</span>' : "ยังไม่มีข้อมูล") + '</div>' +
      '</div>' +
      '<div class="kpi-box">' +
        '<div class="kpi-label">เฉลี่ย 7 วัน (' + stats7.count + ' ครั้ง)</div>' +
        '<div class="kpi-value">' + (stats7.count ? stats7.avgSys + "/" + stats7.avgDia : "-") + '</div>' +
        '<div class="kpi-sub">' + (stats7.count ? 'ชีพจร ' + stats7.avgPulse + ' • <span class="badge ' + avgCls.badgeClass + '">' + avgCls.short + '</span>' : "ไม่มีข้อมูล 7 วัน") + '</div>' +
      '</div>' +
      '<div class="kpi-box">' +
        '<div class="kpi-label">การกินยาวันนี้</div>' +
        '<div class="kpi-value" style="font-size:1.15rem;">' + escapeHtml(todayMedSummary) + '</div>' +
        '<div class="kpi-sub"><button type="button" class="btn btn-link btn-sm" style="padding:0;" data-goto-tab="meds">ไปเช็กยาวันนี้ →</button></div>' +
      '</div>' +
      '<div class="kpi-box">' +
        '<div class="kpi-label">ผล LDL ล่าสุด</div>' +
        '<div class="kpi-value">' + (latestLab ? latestLab.ldl + ' <small style="font-size:0.7rem;">mg/dL</small>' : "-") + '</div>' +
        '<div class="kpi-sub">' + (latestLab ? Medical.formatThaiDate(latestLab.date) : '<button type="button" class="btn btn-link btn-sm" style="padding:0;" data-goto-tab="ldl">เพิ่มผล LDL →</button>') + '</div>' +
      '</div>';

    // Re-bind dynamic goto-tab links inside KPI
    $("bp-overview-kpis").querySelectorAll("[data-goto-tab]").forEach(function (el) {
      el.addEventListener("click", function () {
        switchTab(el.getAttribute("data-goto-tab"));
      });
    });

    // Recent 5 items
    const recent = sortedAll.slice(0, 5);
    const listEl = $("bp-recent-list");
    if (!recent.length) {
      listEl.innerHTML = '<div class="empty-state">ยังไม่มีบันทึกความดัน ลองกรอกค่าทางซ้ายหรือกด "✨ ข้อมูลตัวอย่าง" ด้านบน</div>';
      return;
    }

    listEl.innerHTML = recent.map(function (r) {
      const cls = Medical.classifyBP(r.sys, r.dia);
      const subReadings = r.readings && r.readings.length === 2
        ? ' • เฉลี่ย 2 ครั้ง (' + r.readings[0].sys + '/' + r.readings[0].dia + ', ' + r.readings[1].sys + '/' + r.readings[1].dia + ')'
        : '';
      return (
        '<div class="recent-item">' +
          '<div class="recent-item-main">' +
            '<div class="recent-item-val">' + r.sys + '/' + r.dia + ' <small class="muted-text">mmHg • ชีพจร ' + r.pulse + '</small></div>' +
            '<div class="muted-text">' + Medical.formatThaiDate(r.date) + ' ' + r.time + ' (' + Medical.periodLabel(r.period) + ')' + subReadings + (r.note ? ' • ' + escapeHtml(r.note) : '') + '</div>' +
          '</div>' +
          '<div style="display:flex;align-items:center;gap:6px;">' +
            '<span class="badge ' + cls.badgeClass + '">' + cls.short + '</span>' +
            '<button type="button" class="icon-btn" data-edit-bp="' + r.id + '" title="แก้ไข">✏️</button>' +
          '</div>' +
        '</div>'
      );
    }).join("");

    listEl.querySelectorAll("[data-edit-bp]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        startEditBP(btn.getAttribute("data-edit-bp"));
      });
    });
  }

  // ==================== TAB 2: MEDICATIONS ====================
  function initMedTab() {
    $("med-log-date").value = Storage.formatDateISO(new Date());

    $("med-log-date").addEventListener("change", renderMedChecklist);
    $("med-prev-day").addEventListener("click", function () {
      shiftMedDate(-1);
    });
    $("med-next-day").addEventListener("click", function () {
      shiftMedDate(1);
    });

    $("med-regimen-form").addEventListener("submit", function (e) {
      e.preventDefault();
      const editId = $("med-edit-id").value;
      const item = {
        id: editId || "med-" + Date.now(),
        name: $("med-name").value.trim(),
        dose: $("med-dose").value.trim(),
        category: $("med-category").value,
        slot: $("med-slot").value,
        instruction: $("med-instruction").value.trim(),
        active: true
      };

      if (editId) {
        const idx = appData.medRegimen.findIndex(function (m) { return m.id === editId; });
        if (idx !== -1) {
          item.active = appData.medRegimen[idx].active !== false;
          appData.medRegimen[idx] = item;
        }
        showToast("แก้ไขข้อมูลยาเรียบร้อย");
      } else {
        appData.medRegimen.push(item);
        showToast("เพิ่มยาเข้าสู่รายการประจำแล้ว");
      }

      resetMedForm();
      saveAndRefresh();
    });

    $("med-cancel-edit").addEventListener("click", resetMedForm);
  }

  function shiftMedDate(deltaDays) {
    const cur = $("med-log-date").value || Storage.formatDateISO(new Date());
    const parts = cur.split("-");
    const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    dt.setDate(dt.getDate() + deltaDays);
    $("med-log-date").value = Storage.formatDateISO(dt);
    renderMedChecklist();
  }

  function resetMedForm() {
    $("med-edit-id").value = "";
    $("med-name").value = "";
    $("med-dose").value = "";
    $("med-instruction").value = "";
    $("med-save-btn").textContent = "➕ เพิ่มในรายการยาประจำ";
    $("med-cancel-edit").classList.add("hidden");
  }

  function setMedLogStatus(dateStr, medId, status) {
    appData.medLogs[dateStr] = appData.medLogs[dateStr] || {};
    const existing = appData.medLogs[dateStr][medId];

    if (existing && existing.status === status) {
      // Toggle off
      delete appData.medLogs[dateStr][medId];
      saveAndRefresh();
      return;
    }

    const note = status === "skipped"
      ? (existing && existing.note ? existing.note : "ลืมทานยา")
      : "";

    appData.medLogs[dateStr][medId] = {
      status: status,
      time: nowTimeStr(),
      note: note
    };
    saveAndRefresh();
    showToast(status === "taken" ? "บันทึกว่าทานยาแล้ว 💊" : "บันทึกการงด/ลืมทานยา");
  }

  function updateSkippedMedNote(dateStr, medId, newNote) {
    if (!appData.medLogs[dateStr] || !appData.medLogs[dateStr][medId]) return;
    appData.medLogs[dateStr][medId].note = newNote.trim();
    Storage.saveData(appData);
    showToast("อัปเดตเหตุผลเรียบร้อย");
  }

  function renderMedChecklist() {
    const dateStr = $("med-log-date").value || Storage.formatDateISO(new Date());
    const activeMeds = (appData.medRegimen || []).filter(function (m) { return m.active !== false; });
    const dayLog = (appData.medLogs && appData.medLogs[dateStr]) || {};

    let takenCount = 0;
    activeMeds.forEach(function (m) {
      if (dayLog[m.id] && dayLog[m.id].status === "taken") takenCount++;
    });

    const pct = activeMeds.length ? Math.round((takenCount / activeMeds.length) * 100) : 0;
    $("med-day-progress").innerHTML =
      '<div style="display:flex;justify-content:space-between;font-size:0.9rem;font-weight:700;">' +
        '<span>ความคืบหน้าวันที่ ' + Medical.formatThaiDateFull(dateStr) + '</span>' +
        '<span>ทานแล้ว ' + takenCount + ' / ' + activeMeds.length + ' รายการ (' + pct + '%)</span>' +
      '</div>' +
      '<div class="progress-track"><div class="progress-fill" style="width:' + pct + '%"></div></div>';

    const container = $("med-checklist-container");
    if (!activeMeds.length) {
      container.innerHTML = '<div class="empty-state">ยังไม่มีรายการยาประจำ กรุณาเพิ่มยาทางด้านขวา</div>';
      return;
    }

    const slotOrder = ["เช้า", "กลางวัน", "เย็น", "ก่อนนอน"];
    let html = "";

    slotOrder.forEach(function (slot) {
      const medsInSlot = activeMeds.filter(function (m) { return m.slot === slot; });
      if (!medsInSlot.length) return;
      html += '<div class="med-slot-header">🕒 เวลากินยา: ' + slot + '</div>';
      medsInSlot.forEach(function (m) {
        const log = dayLog[m.id];
        const statusClass = log ? log.status : "";
        const catBadge = m.category === "bp"
          ? '<span class="badge badge-info">ลดความดัน</span>'
          : m.category === "ldl"
          ? '<span class="badge badge-elevated">ลดไขมัน LDL</span>'
          : '<span class="badge badge-neutral">อื่นๆ</span>';

        const statusNote = log
          ? (log.status === "taken"
              ? "✅ ทานแล้วเมื่อ " + log.time
              : "⚠️ งด/ลืมทาน (" + (log.note || "-") + ")")
          : "⏳ ยังไม่บันทึก";

        const skipReasonHtml = statusClass === "skipped"
          ? '<div style="margin-top:6px;"><input type="text" class="med-skip-note" data-skip-note-id="' + m.id + '" value="' + escapeHtml(log.note || "") + '" placeholder="ระบุเหตุผลที่งด/ลืมทาน..." style="padding:5px 8px;font-size:0.84rem;" /></div>'
          : "";

        html +=
          '<div class="med-check-card ' + statusClass + '">' +
            '<div class="med-check-info">' +
              '<div class="med-title">' + escapeHtml(m.name) + ' ' + catBadge + '</div>' +
              '<div class="med-meta">' + escapeHtml(m.dose) + (m.instruction ? ' • ' + escapeHtml(m.instruction) : '') + '</div>' +
              '<div class="med-meta" style="margin-top:3px;font-weight:600;">' + escapeHtml(statusNote) + '</div>' +
              skipReasonHtml +
            '</div>' +
            '<div class="med-actions">' +
              '<button type="button" class="btn btn-sm ' + (statusClass === "taken" ? "btn-primary" : "btn-outline") + '" data-med-action="taken" data-med-id="' + m.id + '">✓ กินแล้ว</button>' +
              '<button type="button" class="btn btn-sm ' + (statusClass === "skipped" ? "btn-danger" : "btn-outline") + '" data-med-action="skipped" data-med-id="' + m.id + '">✕ งด/ลืม</button>' +
            '</div>' +
          '</div>';
      });
    });

    container.innerHTML = html;
    container.querySelectorAll("[data-med-action]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        setMedLogStatus(dateStr, btn.getAttribute("data-med-id"), btn.getAttribute("data-med-action"));
      });
    });
    container.querySelectorAll("[data-skip-note-id]").forEach(function (inp) {
      inp.addEventListener("change", function () {
        updateSkippedMedNote(dateStr, inp.getAttribute("data-skip-note-id"), inp.value);
      });
    });
  }

  function renderMedRegimenList() {
    const meds = appData.medRegimen || [];
    $("med-count-label").textContent = meds.length + " รายการ";
    const listEl = $("med-regimen-list");
    if (!meds.length) {
      listEl.innerHTML = '<div class="empty-state">ยังไม่มีรายการยาประจำ</div>';
      return;
    }

    listEl.innerHTML = meds.map(function (m) {
      const isPaused = m.active === false;
      return (
        '<div class="regimen-item ' + (isPaused ? 'paused' : '') + '">' +
          '<div>' +
            '<strong>' + escapeHtml(m.name) + '</strong> <span class="muted-text">(' + escapeHtml(m.dose) + ')</span>' +
            '<div class="muted-text">เวลา: ' + escapeHtml(m.slot) + (m.instruction ? ' • ' + escapeHtml(m.instruction) : '') + (isPaused ? ' • [พักใช้ชั่วคราว]' : '') + '</div>' +
          '</div>' +
          '<div style="display:flex;gap:5px;">' +
            '<button type="button" class="icon-btn" data-toggle-med="' + m.id + '" title="เปิด/พักการใช้ยา">' + (isPaused ? "▶️" : "⏸️") + '</button>' +
            '<button type="button" class="icon-btn" data-edit-med="' + m.id + '" title="แก้ไข">✏️</button>' +
            '<button type="button" class="icon-btn" data-del-med="' + m.id + '" title="ลบ">🗑️</button>' +
          '</div>' +
        '</div>'
      );
    }).join("");

    listEl.querySelectorAll("[data-toggle-med]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-toggle-med");
        const med = appData.medRegimen.find(function (m) { return m.id === id; });
        if (med) {
          med.active = med.active === false;
          saveAndRefresh();
        }
      });
    });

    listEl.querySelectorAll("[data-edit-med]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-edit-med");
        const med = appData.medRegimen.find(function (m) { return m.id === id; });
        if (!med) return;
        $("med-edit-id").value = med.id;
        $("med-name").value = med.name;
        $("med-dose").value = med.dose;
        $("med-category").value = med.category || "bp";
        $("med-slot").value = med.slot || "เช้า";
        $("med-instruction").value = med.instruction || "";
        $("med-save-btn").textContent = "✅ บันทึกการแก้ไขยา";
        $("med-cancel-edit").classList.remove("hidden");
      });
    });

    listEl.querySelectorAll("[data-del-med]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const id = btn.getAttribute("data-del-med");
        if (!confirm("ต้องการลบยานี้ออกจากรายการประจำใช่หรือไม่?")) return;
        appData.medRegimen = appData.medRegimen.filter(function (m) { return m.id !== id; });
        saveAndRefresh();
        showToast("ลบรายการยาแล้ว");
      });
    });
  }

  // ==================== TAB 3: LDL & PROFILE ====================
  function initLDLAndProfileTab() {
    $("lab-date").value = Storage.formatDateISO(new Date());

    $("lab-form").addEventListener("submit", function (e) {
      e.preventDefault();
      const editId = $("lab-edit-id").value;
      const rec = {
        id: editId || "lab-" + Date.now(),
        date: $("lab-date").value,
        place: $("lab-place").value.trim(),
        ldl: Number($("lab-ldl").value),
        tc: $("lab-tc").value ? Number($("lab-tc").value) : null,
        hdl: $("lab-hdl").value ? Number($("lab-hdl").value) : null,
        tg: $("lab-tg").value ? Number($("lab-tg").value) : null,
        note: $("lab-note").value.trim()
      };

      if (editId) {
        const idx = appData.labRecords.findIndex(function (x) { return x.id === editId; });
        if (idx !== -1) appData.labRecords[idx] = rec;
        showToast("แก้ไขผลเลือดเรียบร้อย");
      } else {
        appData.labRecords.push(rec);
        showToast("บันทึกผลไขมันในเลือดเรียบร้อย");
      }

      resetLabForm();
      saveAndRefresh();
    });

    $("lab-cancel-edit").addEventListener("click", resetLabForm);

    $("profile-form").addEventListener("submit", function (e) {
      e.preventDefault();
      appData.profile = {
        name: $("prof-name").value.trim(),
        age: $("prof-age").value.trim(),
        hn: $("prof-hn").value.trim(),
        doctor: $("prof-doctor").value.trim(),
        conditions: $("prof-conditions").value.trim(),
        targetSys: Number($("prof-target-sys").value) || 130,
        targetDia: Number($("prof-target-dia").value) || 80,
        targetLdl: Number($("prof-target-ldl").value) || 100
      };
      saveAndRefresh();
      showToast("บันทึกข้อมูลส่วนตัวและเป้าหมายแล้ว");
    });

    // Backup & Restore
    $("btn-backup-json").addEventListener("click", function () {
      const blob = new Blob([JSON.stringify(appData, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "bp-ldl-backup-" + Storage.formatDateISO(new Date()) + ".json";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      showToast("ดาวน์โหลดไฟล์สำรองข้อมูลแล้ว");
    });

    $("input-restore-json").addEventListener("change", function (e) {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = function (ev) {
        try {
          const parsed = JSON.parse(ev.target.result);
          if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.bpRecords)) {
            alert("ไฟล์ไม่ถูกต้อง กรุณาเลือกไฟล์สำรองจากแอปนี้");
            return;
          }
          appData = Object.assign(Storage.defaultData(), parsed);
          saveAndRefresh();
          showToast("กู้คืนข้อมูลเรียบร้อยแล้ว");
        } catch (err) {
          alert("ไม่สามารถอ่านไฟล์ JSON ได้: " + err.message);
        }
      };
      reader.readAsText(file);
      e.target.value = "";
    });

    $("btn-clear-all").addEventListener("click", function () {
      if (!confirm("ต้องการล้างข้อมูลทั้งหมดในเครื่องนี้ใช่หรือไม่? (แนะนำสำรองไฟล์ JSON ก่อน)")) return;
      appData = Storage.defaultData();
      saveAndRefresh();
      showToast("ล้างข้อมูลทั้งหมดเรียบร้อย");
    });
  }

  function resetLabForm() {
    $("lab-edit-id").value = "";
    $("lab-date").value = Storage.formatDateISO(new Date());
    $("lab-place").value = "";
    $("lab-ldl").value = "";
    $("lab-tc").value = "";
    $("lab-hdl").value = "";
    $("lab-tg").value = "";
    $("lab-note").value = "";
    $("lab-submit-btn").textContent = "💾 บันทึกผลเลือด";
    $("lab-cancel-edit").classList.add("hidden");
  }

  function renderProfileAndLabs() {
    const p = appData.profile || {};
    $("prof-name").value = p.name || "";
    $("prof-age").value = p.age || "";
    $("prof-hn").value = p.hn || "";
    $("prof-doctor").value = p.doctor || "";
    $("prof-conditions").value = p.conditions || "";
    $("prof-target-sys").value = p.targetSys || 130;
    $("prof-target-dia").value = p.targetDia || 80;
    $("prof-target-ldl").value = p.targetLdl || 100;

    const labs = (appData.labRecords || []).slice().sort(function (a, b) {
      return (b.date || "").localeCompare(a.date || "");
    });
    const listEl = $("lab-history-list");
    if (!labs.length) {
      listEl.innerHTML = '<div class="empty-state">ยังไม่มีประวัติผลเลือด</div>';
      return;
    }

    listEl.innerHTML = labs.map(function (l) {
      const cls = Medical.classifyLDL(l.ldl, p.targetLdl);
      const extras = [];
      if (l.tc) extras.push("TC: " + l.tc);
      if (l.hdl) extras.push("HDL: " + l.hdl);
      if (l.tg) extras.push("TG: " + l.tg);
      return (
        '<div class="recent-item">' +
          '<div class="recent-item-main">' +
            '<div class="recent-item-val">LDL: ' + l.ldl + ' mg/dL <span class="badge ' + cls.badgeClass + '">' + cls.label + '</span></div>' +
            '<div class="muted-text">' + Medical.formatThaiDateFull(l.date) + (l.place ? ' • ' + escapeHtml(l.place) : '') + (extras.length ? ' • ' + extras.join(' | ') : '') + '</div>' +
            (l.note ? '<div class="muted-text">📝 ' + escapeHtml(l.note) + '</div>' : '') +
          '</div>' +
          '<div style="display:flex;gap:5px;">' +
            '<button type="button" class="icon-btn" data-edit-lab="' + l.id + '" title="แก้ไข">✏️</button>' +
            '<button type="button" class="icon-btn" data-del-lab="' + l.id + '" title="ลบ">🗑️</button>' +
          '</div>' +
        '</div>'
      );
    }).join("");

    listEl.querySelectorAll("[data-edit-lab]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        const l = appData.labRecords.find(function (x) { return x.id === btn.getAttribute("data-edit-lab"); });
        if (!l) return;
        $("lab-edit-id").value = l.id;
        $("lab-date").value = l.date;
        $("lab-place").value = l.place || "";
        $("lab-ldl").value = l.ldl;
        $("lab-tc").value = l.tc || "";
        $("lab-hdl").value = l.hdl || "";
        $("lab-tg").value = l.tg || "";
        $("lab-note").value = l.note || "";
        $("lab-submit-btn").textContent = "✅ บันทึกการแก้ไขผลเลือด";
        $("lab-cancel-edit").classList.remove("hidden");
      });
    });

    listEl.querySelectorAll("[data-del-lab]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        if (!confirm("ต้องการลบผลตรวจเลือดรายการนี้ใช่หรือไม่?")) return;
        appData.labRecords = appData.labRecords.filter(function (x) { return x.id !== btn.getAttribute("data-del-lab"); });
        saveAndRefresh();
        showToast("ลบผลเลือดแล้ว");
      });
    });
  }

  // ==================== TAB 4: HISTORY & CHARTS ====================
  function initHistoryTab() {
    const today = Storage.formatDateISO(new Date());
    const d30 = new Date(); d30.setDate(d30.getDate() - 29);
    $("hist-start").value = Storage.formatDateISO(d30);
    $("hist-end").value = today;

    $("hist-range").addEventListener("change", function () {
      $("hist-custom-dates").classList.toggle("hidden", $("hist-range").value !== "custom");
      renderHistoryTab();
    });
    $("hist-start").addEventListener("change", renderHistoryTab);
    $("hist-end").addEventListener("change", renderHistoryTab);
    $("hist-period").addEventListener("change", renderHistoryTab);
  }

  function renderHistoryTab() {
    const bounds = Medical.getDateBounds($("hist-range").value, $("hist-start").value, $("hist-end").value);
    const periodFilter = $("hist-period").value;
    const filtered = Medical.filterBPRecords(appData.bpRecords, bounds, periodFilter);
    const prof = appData.profile;
    const stats = Medical.computeBPStats(filtered, prof.targetSys, prof.targetDia);
    const adherence = Medical.computeMedAdherence(appData, bounds);
    const avgCls = Medical.classifyBP(stats.avgSys, stats.avgDia);

    $("hist-kpi-strip").innerHTML =
      '<div class="kpi-box">' +
        '<div class="kpi-label">ความดันเฉลี่ย (' + stats.count + ' ครั้ง)</div>' +
        '<div class="kpi-value">' + (stats.count ? stats.avgSys + "/" + stats.avgDia : "-") + '</div>' +
        '<div class="kpi-sub">' + (stats.count ? '<span class="badge ' + avgCls.badgeClass + '">' + avgCls.label + '</span> • ชีพจร ' + stats.avgPulse : "ไม่มีข้อมูล") + '</div>' +
      '</div>' +
      '<div class="kpi-box">' +
        '<div class="kpi-label">ช่วงเช้า vs ช่วงเย็น</div>' +
        '<div class="kpi-value" style="font-size:1.2rem;">' + (stats.morningAvg ? stats.morningAvg.sys + "/" + stats.morningAvg.dia : "-") + ' | ' + (stats.eveningAvg ? stats.eveningAvg.sys + "/" + stats.eveningAvg.dia : "-") + '</div>' +
        '<div class="kpi-sub">เช้า ' + (stats.morningAvg ? stats.morningAvg.count : 0) + ' ครั้ง • เย็น ' + (stats.eveningAvg ? stats.eveningAvg.count : 0) + ' ครั้ง</div>' +
      '</div>' +
      '<div class="kpi-box">' +
        '<div class="kpi-label">ต่ำสุด – สูงสุด</div>' +
        '<div class="kpi-value" style="font-size:1.2rem;">' + (stats.count ? stats.minSys + "–" + stats.maxSys + " / " + stats.minDia + "–" + stats.maxDia : "-") + '</div>' +
        '<div class="kpi-sub">เกินเป้าหมาย ' + stats.overTargetCount + ' ครั้ง</div>' +
      '</div>' +
      '<div class="kpi-box">' +
        '<div class="kpi-label">วินัยการกินยา</div>' +
        '<div class="kpi-value">' + (adherence.daysLogged ? adherence.rate + "%" : "-") + '</div>' +
        '<div class="kpi-sub">' + (adherence.daysLogged ? "ทาน " + adherence.totalTaken + "/" + adherence.totalScheduled + " มื้อ (" + adherence.daysLogged + " วัน)" : "ยังไม่บันทึกยา") + '</div>' +
      '</div>';

    Charts.drawBPTrendChart($("bp-trend-chart"), filtered, {
      targetSys: prof.targetSys,
      targetDia: prof.targetDia
    });
    Charts.drawLDLTrendChart($("ldl-trend-chart"), appData.labRecords, prof.targetLdl);

    $("hist-row-count").textContent = filtered.length + " รายการ";
    const tbody = $("hist-table-body");
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="8" class="empty-state">ไม่พบข้อมูลความดันในช่วงเวลาที่เลือก</td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(function (r) {
      const cls = Medical.classifyBP(r.sys, r.dia);
      const twoNote = r.readings && r.readings.length === 2
        ? '<br><span class="muted-text" style="font-size:0.78rem;">2 ครั้ง: ' + r.readings[0].sys + '/' + r.readings[0].dia + ', ' + r.readings[1].sys + '/' + r.readings[1].dia + '</span>'
        : '';
      const note = [r.symptom && r.symptom !== "ปกติ ไม่มีอาการ" ? r.symptom : "", r.note].filter(Boolean).join(" • ") || "-";
      return (
        '<tr>' +
          '<td><strong>' + Medical.formatThaiDate(r.date) + '</strong><br><span class="muted-text">' + r.time + '</span></td>' +
          '<td>' + Medical.periodLabel(r.period) + '</td>' +
          '<td><strong>' + r.sys + ' / ' + r.dia + '</strong>' + twoNote + '</td>' +
          '<td>' + r.pulse + '</td>' +
          '<td><span class="badge ' + cls.badgeClass + '">' + cls.label + '</span></td>' +
          '<td>' + escapeHtml(Medical.getDayMedSummaryText(appData, r.date)) + '</td>' +
          '<td>' + escapeHtml(note) + '</td>' +
          '<td>' +
            '<button type="button" class="icon-btn" data-hist-edit="' + r.id + '" title="แก้ไข">✏️</button> ' +
            '<button type="button" class="icon-btn" data-hist-del="' + r.id + '" title="ลบ">🗑️</button>' +
          '</td>' +
        '</tr>'
      );
    }).join("");

    tbody.querySelectorAll("[data-hist-edit]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        startEditBP(btn.getAttribute("data-hist-edit"));
      });
    });
    tbody.querySelectorAll("[data-hist-del]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        deleteBPRecord(btn.getAttribute("data-hist-del"));
      });
    });
  }

  // ==================== TAB 5: EXPORT (LINE / PNG / PDF) ====================
  function getExportConfig() {
    return {
      range: $("exp-range").value,
      start: $("exp-start").value,
      end: $("exp-end").value,
      includeProfile: $("exp-inc-profile").checked,
      includeLDL: $("exp-inc-ldl").checked,
      includeMeds: $("exp-inc-meds").checked,
      includeDaily: $("exp-inc-daily").checked
    };
  }

  function initExportTab() {
    const today = Storage.formatDateISO(new Date());
    const d30 = new Date(); d30.setDate(d30.getDate() - 29);
    $("exp-start").value = Storage.formatDateISO(d30);
    $("exp-end").value = today;

    ["exp-range", "exp-start", "exp-end", "exp-inc-profile", "exp-inc-ldl", "exp-inc-meds", "exp-inc-daily"].forEach(function (id) {
      $(id).addEventListener("change", function () {
        if (id === "exp-range") {
          $("exp-custom-dates").classList.toggle("hidden", $("exp-range").value !== "custom");
        }
        renderExportTab();
      });
    });

    $("line-preview-text").addEventListener("input", function () {
      const text = $("line-preview-text").value;
      $("btn-share-line-url").href = "https://line.me/R/share?text=" + encodeURIComponent(text);
    });

    $("btn-copy-line").addEventListener("click", function () {
      const txt = $("line-preview-text").value;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () {
          showToast("คัดลอกข้อความสำหรับส่ง LINE แล้ว!");
        }).catch(function () {
          fallbackCopy($("line-preview-text"));
        });
      } else {
        fallbackCopy($("line-preview-text"));
      }
    });

    $("btn-download-png").addEventListener("click", function () {
      const cfg = getExportConfig();
      currentExportPages = Exporter.renderReportPages(appData, cfg);
      const baseName = "bp-report-" + Storage.formatDateISO(new Date());
      Exporter.downloadPNGPages(currentExportPages, baseName);
      showToast("กำลังดาวน์โหลดรูปภาพ (" + currentExportPages.length + " หน้า)");
    });

    $("btn-download-pdf").addEventListener("click", function () {
      const cfg = getExportConfig();
      currentExportPages = Exporter.renderReportPages(appData, cfg);
      const filename = "bp-report-" + Storage.formatDateISO(new Date()) + ".pdf";
      Exporter.downloadPDFPages(currentExportPages, filename);
      showToast("ดาวน์โหลดไฟล์ PDF เรียบร้อย (" + currentExportPages.length + " หน้า)");
    });

    $("btn-print-pdf").addEventListener("click", function () {
      const cfg = getExportConfig();
      $("print-report-area").innerHTML = Exporter.buildPrintHTML(appData, cfg);
      window.print();
    });
  }

  function fallbackCopy(textarea) {
    textarea.select();
    textarea.setSelectionRange(0, 99999);
    document.execCommand("copy");
    showToast("คัดลอกข้อความสำหรับส่ง LINE แล้ว!");
  }

  function renderExportTab() {
    const cfg = getExportConfig();
    const lineText = Exporter.generateLineText(appData, cfg);
    $("line-preview-text").value = lineText;
    $("btn-share-line-url").href = "https://line.me/R/share?text=" + encodeURIComponent(lineText);

    currentExportPages = Exporter.renderReportPages(appData, cfg);
    $("report-page-info").textContent = "ทั้งหมด " + currentExportPages.length + " หน้า (A4)";

    const previewCanvas = $("report-preview-canvas");
    if (currentExportPages.length > 0 && previewCanvas) {
      const pCtx = previewCanvas.getContext("2d");
      pCtx.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
      pCtx.drawImage(currentExportPages[0], 0, 0);
    }
  }

  // ==================== GOOGLE SHEETS SYNC ====================
  function updateGSStatusBadge(text, badgeClass) {
    const el = $("gs-status-badge");
    if (!el) return;
    el.className = "badge " + (badgeClass || "badge-neutral");
    el.textContent = text;
  }

  function renderGoogleSheetsUI() {
    const cfg = GSheets.loadConfig();
    $("gs-webapp-url").value = cfg.webAppUrl;
    $("gs-secret").value = cfg.secret;
    $("gs-autosync").checked = cfg.autoSync;
    if (cfg.webAppUrl) {
      updateGSStatusBadge(cfg.autoSync ? "ซิงค์อัตโนมัติเปิดอยู่" : "ตั้งค่า URL แล้ว", "badge-info");
    } else {
      updateGSStatusBadge("ยังไม่เชื่อมต่อ", "badge-neutral");
    }
    $("gs-last-sync").textContent = cfg.lastSyncedAt ? ("ซิงค์ล่าสุด: " + cfg.lastSyncedAt) : "";
  }

  function getGSFormValues() {
    return {
      webAppUrl: $("gs-webapp-url").value.trim(),
      secret: $("gs-secret").value.trim(),
      autoSync: $("gs-autosync").checked,
      lastSyncedAt: GSheets.loadConfig().lastSyncedAt
    };
  }

  function scheduleAutoSyncToSheets() {
    const cfg = GSheets.loadConfig();
    if (!cfg.autoSync || !cfg.webAppUrl) return;
    clearTimeout(gsAutoSyncTimer);
    gsAutoSyncTimer = setTimeout(async function () {
      try {
        updateGSStatusBadge("กำลังซิงค์...", "badge-elevated");
        const activeUser = Storage.getActiveUser(store);
        const res = await GSheets.pushProfileData(cfg.webAppUrl, cfg.secret, activeUser, appData);
        cfg.lastSyncedAt = res.syncedAt || nowTimeStr();
        GSheets.saveConfig(cfg);
        $("gs-last-sync").textContent = "ซิงค์อัตโนมัติล่าสุด: " + cfg.lastSyncedAt;
        updateGSStatusBadge("ซิงค์สำเร็จ ✓", "badge-normal");
      } catch (err) {
        updateGSStatusBadge("ซิงค์ไม่สำเร็จ", "badge-high2");
        console.warn("Google Sheets auto-sync error:", err);
      }
    }, 900);
  }

  async function autoPullFromSheets(silent) {
    const cfg = GSheets.loadConfig();
    if (!cfg.autoSync || !cfg.webAppUrl || gsAutoPullInFlight) return;

    const activeUser = Storage.getActiveUser(store);
    if (!activeUser) return;
    if (activeUser.pin && !unlockedUserIds[activeUser.id]) return;

    gsAutoPullInFlight = true;
    const saveVersionBeforePull = gsLocalSaveVersion;

    try {
      updateGSStatusBadge("กำลังตรวจสอบข้อมูลล่าสุด...", "badge-elevated");
      const res = await GSheets.pullProfileData(cfg.webAppUrl, cfg.secret, activeUser.id);

      if (gsLocalSaveVersion !== saveVersionBeforePull) {
        renderGoogleSheetsUI();
        return;
      }

      if (!res.found || !res.data) {
        updateGSStatusBadge("ซิงค์อัตโนมัติเปิดอยู่", "badge-info");
        return;
      }

      if (res.updatedAt && String(res.updatedAt) === String(cfg.lastSyncedAt)) {
        updateGSStatusBadge("ข้อมูลล่าสุดแล้ว ✓", "badge-normal");
        return;
      }

      Storage.saveData(res.data);
      store = Storage.loadStore();
      appData = Storage.getActiveUser(store).data;
      cfg.lastSyncedAt = res.updatedAt ? String(res.updatedAt) : nowTimeStr();
      GSheets.saveConfig(cfg);

      renderProfileSwitcher();
      renderAll();
      renderGoogleSheetsUI();
      updateGSStatusBadge("ดึงข้อมูลล่าสุดแล้ว ✓", "badge-normal");

      if (!silent) {
        showToast("อัปเดตข้อมูลล่าสุดจาก Google Sheets แล้ว ✓");
      }
    } catch (err) {
      updateGSStatusBadge("ซิงค์ไม่สำเร็จ", "badge-high2");
      console.warn("Google Sheets auto-pull error:", err);
    } finally {
      gsAutoPullInFlight = false;
    }
  }

  function initGoogleSheetsSync() {
    renderGoogleSheetsUI();

    $("gs-config-form").addEventListener("submit", function (e) {
      e.preventDefault();
      const cfg = getGSFormValues();
      GSheets.saveConfig(cfg);
      renderGoogleSheetsUI();
      showToast("บันทึกการตั้งค่า Google Sheets แล้ว");
    });

    $("btn-gs-test").addEventListener("click", async function () {
      const cfg = getGSFormValues();
      GSheets.saveConfig(cfg);
      try {
        updateGSStatusBadge("กำลังทดสอบ...", "badge-elevated");
        const res = await GSheets.testConnection(cfg.webAppUrl, cfg.secret);
        updateGSStatusBadge("เชื่อมต่อสำเร็จ ✓", "badge-normal");
        showToast(res.message || "เชื่อมต่อ Google Sheets สำเร็จ!");
      } catch (err) {
        updateGSStatusBadge("เชื่อมต่อไม่ได้", "badge-high2");
        alert("ทดสอบการเชื่อมต่อไม่สำเร็จ: " + err.message);
      }
    });

    $("btn-gs-push").addEventListener("click", async function () {
      const cfg = getGSFormValues();
      GSheets.saveConfig(cfg);
      try {
        updateGSStatusBadge("กำลังส่งข้อมูล...", "badge-elevated");
        const activeUser = Storage.getActiveUser(store);
        const res = await GSheets.pushProfileData(cfg.webAppUrl, cfg.secret, activeUser, appData);
        cfg.lastSyncedAt = res.syncedAt || nowTimeStr();
        GSheets.saveConfig(cfg);
        $("gs-last-sync").textContent = "ซิงค์ล่าสุด: " + cfg.lastSyncedAt;
        updateGSStatusBadge("ซิงค์สำเร็จ ✓", "badge-normal");
        showToast("ส่งข้อมูลขึ้น Google Sheets เรียบร้อย (" + res.bpCount + " ความดัน, " + res.labCount + " ผลเลือด)");
      } catch (err) {
        updateGSStatusBadge("ส่งข้อมูลพลาด", "badge-high2");
        alert("ส่งข้อมูลขึ้น Google Sheets ไม่สำเร็จ: " + err.message);
      }
    });

    $("btn-gs-pull").addEventListener("click", async function () {
      const cfg = getGSFormValues();
      GSheets.saveConfig(cfg);
      try {
        updateGSStatusBadge("กำลังดึงข้อมูล...", "badge-elevated");
        const activeUser = Storage.getActiveUser(store);
        const res = await GSheets.pullProfileData(cfg.webAppUrl, cfg.secret, activeUser.id);
        if (!res.found || !res.data) {
          updateGSStatusBadge("ไม่พบข้อมูลบน Sheets", "badge-neutral");
          showToast("ยังไม่พบข้อมูลของโปรไฟล์นี้บน Google Sheets");
          return;
        }
        if (!confirm("พบข้อมูลบน Google Sheets (อัปเดตเมื่อ " + (res.updatedAt || "-") + ") ต้องการนำมาแทนที่ข้อมูลในเครื่องตอนนี้ใช่หรือไม่?")) {
          renderGoogleSheetsUI();
          return;
        }
        Storage.saveData(res.data);
        store = Storage.loadStore();
        appData = Storage.getActiveUser(store).data;
        cfg.lastSyncedAt = res.updatedAt || nowTimeStr();
        GSheets.saveConfig(cfg);
        renderProfileSwitcher();
        renderAll();
        renderGoogleSheetsUI();
        updateGSStatusBadge("ดึงข้อมูลสำเร็จ ✓", "badge-normal");
        showToast("ดึงข้อมูลจาก Google Sheets มาที่เครื่องนี้เรียบร้อย!");
      } catch (err) {
        updateGSStatusBadge("ดึงข้อมูลพลาด", "badge-high2");
        alert("ดึงข้อมูลจาก Google Sheets ไม่สำเร็จ: " + err.message);
      }
    });
  }

  // ==================== DEMO DATA & BOOT ====================
  function initDemoButton() {
    $("btn-load-demo").addEventListener("click", function () {
      if (appData.bpRecords.length > 0) {
        if (!confirm("ต้องการโหลดข้อมูลตัวอย่าง (21 วัน + ผล LDL 3 ครั้ง) แทนที่ข้อมูลปัจจุบันใช่หรือไม่?")) return;
      }
      appData = Storage.generateDemoData();
      saveAndRefresh();
      showToast("โหลดข้อมูลตัวอย่างเรียบร้อย ลองดูกราฟและแท็บส่งออกได้เลย!");
    });
  }

  function renderAll() {
    renderBPOverview();
    renderMedChecklist();
    renderMedRegimenList();
    renderProfileAndLabs();
    if ($("tab-history").classList.contains("active")) renderHistoryTab();
    if ($("tab-export").classList.contains("active")) renderExportTab();
  }

  document.addEventListener("DOMContentLoaded", function () {
    initThemeToggle();
    initProfilesAndPin();
    initTabs();
    initBPForm();
    initMedTab();
    initLDLAndProfileTab();
    initGoogleSheetsSync();
    initHistoryTab();
    initExportTab();
    initDemoButton();
    renderAll();

    autoPullFromSheets(false);

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "visible") {
        autoPullFromSheets(true);
      }
    });
  });
})(window);
