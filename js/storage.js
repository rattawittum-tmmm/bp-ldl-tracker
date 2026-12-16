(function (global) {
  "use strict";

  const LEGACY_STORAGE_KEY = "bp_ldl_tracker_data_v1";
  const STORE_KEY = "bp_ldl_tracker_multi_v2";
  const THEME_KEY = "bp_ldl_tracker_theme";

  function defaultData() {
    return {
      profile: {
        name: "",
        age: "",
        hn: "",
        doctor: "",
        conditions: "ความดันโลหิตสูง, ไขมันในเลือด LDL สูง",
        targetSys: 130,
        targetDia: 80,
        targetLdl: 100
      },
      bpRecords: [],
      medRegimen: [
        {
          id: "med-default-1",
          name: "ยาลดความดันโลหิต (ตัวอย่าง: Amlodipine)",
          dose: "5 mg (1 เม็ด)",
          category: "bp",
          slot: "เช้า",
          instruction: "หลังอาหารเช้า (แก้ไขชื่อยาให้ตรงกับที่หมอสั่งได้)",
          active: true
        },
        {
          id: "med-default-2",
          name: "ยาลดไขมัน LDL (ตัวอย่าง: Atorvastatin)",
          dose: "20 mg (1 เม็ด)",
          category: "ldl",
          slot: "ก่อนนอน",
          instruction: "ก่อนนอนวันละ 1 ครั้ง (แก้ไขชื่อยาให้ตรงกับที่หมอสั่งได้)",
          active: true
        }
      ],
      medLogs: {}, // { "YYYY-MM-DD": { "<medId>": { status: "taken"|"skipped", time: "08:15", note: "" } } }
      labRecords: []
    };
  }

  function normalizeData(parsed) {
    const base = defaultData();
    const p = parsed && typeof parsed === "object" ? parsed : {};
    return {
      profile: Object.assign({}, base.profile, p.profile || {}),
      bpRecords: Array.isArray(p.bpRecords) ? p.bpRecords : [],
      medRegimen: Array.isArray(p.medRegimen) ? p.medRegimen : base.medRegimen,
      medLogs: p.medLogs && typeof p.medLogs === "object" ? p.medLogs : {},
      labRecords: Array.isArray(p.labRecords) ? p.labRecords : []
    };
  }

  function loadStore() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.users && typeof parsed.users === "object") {
          const ids = Object.keys(parsed.users);
          if (ids.length > 0) {
            ids.forEach(function (id) {
              parsed.users[id].data = normalizeData(parsed.users[id].data);
              parsed.users[id].pin = parsed.users[id].pin ? String(parsed.users[id].pin) : "";
              parsed.users[id].label = parsed.users[id].label || "ผู้ใช้งาน";
            });
            if (!parsed.activeUserId || !parsed.users[parsed.activeUserId]) {
              parsed.activeUserId = ids[0];
            }
            return parsed;
          }
        }
      }

      // Migrate v1 data if present
      let initialData = defaultData();
      let initialLabel = "ผู้ใช้งานหลัก";
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (legacyRaw) {
        initialData = normalizeData(JSON.parse(legacyRaw));
        if (initialData.profile && initialData.profile.name) {
          initialLabel = initialData.profile.name;
        }
      }

      const freshStore = {
        activeUserId: "user-1",
        users: {
          "user-1": {
            id: "user-1",
            label: initialLabel,
            pin: "",
            data: initialData
          }
        }
      };
      saveStore(freshStore);
      return freshStore;
    } catch (err) {
      console.error("Failed to load store:", err);
      return {
        activeUserId: "user-1",
        users: {
          "user-1": { id: "user-1", label: "ผู้ใช้งานหลัก", pin: "", data: defaultData() }
        }
      };
    }
  }

  function saveStore(store) {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  }

  function getActiveUser(store) {
    return store.users[store.activeUserId] || store.users[Object.keys(store.users)[0]];
  }

  function getUsersList(store) {
    return Object.keys(store.users).map(function (id) {
      const u = store.users[id];
      return {
        id: u.id,
        label: u.label,
        hasPin: Boolean(u.pin),
        profileName: (u.data && u.data.profile && u.data.profile.name) || "",
        bpCount: (u.data && u.data.bpRecords && u.data.bpRecords.length) || 0
      };
    });
  }

  function createUser(store, label, pin) {
    const id = "user-" + Date.now();
    const cleanLabel = (label || "").trim() || "ผู้ใช้งานใหม่";
    const data = defaultData();
    data.profile.name = cleanLabel;
    store.users[id] = {
      id: id,
      label: cleanLabel,
      pin: (pin || "").trim(),
      data: data
    };
    store.activeUserId = id;
    saveStore(store);
    return store.users[id];
  }

  function updateUserMeta(store, userId, updates) {
    const u = store.users[userId];
    if (!u) return;
    if (typeof updates.label === "string" && updates.label.trim()) {
      u.label = updates.label.trim();
    }
    if (typeof updates.pin === "string") {
      u.pin = updates.pin.trim();
    }
    saveStore(store);
  }

  function deleteUser(store, userId) {
    const ids = Object.keys(store.users);
    if (ids.length <= 1 || !store.users[userId]) return false;
    delete store.users[userId];
    if (store.activeUserId === userId) {
      store.activeUserId = Object.keys(store.users)[0];
    }
    saveStore(store);
    return true;
  }

  function loadData() {
    const store = loadStore();
    return getActiveUser(store).data;
  }

  function saveData(data) {
    const store = loadStore();
    const user = getActiveUser(store);
    user.data = normalizeData(data);
    saveStore(store);
  }

  function getThemePref() {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") return saved;
    if (global.matchMedia && global.matchMedia("(prefers-color-scheme: dark)").matches) {
      return "dark";
    }
    return "light";
  }

  function setThemePref(theme) {
    localStorage.setItem(THEME_KEY, theme);
  }

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatDateISO(d) {
    const dt = d instanceof Date ? d : new Date(d);
    return dt.getFullYear() + "-" + pad2(dt.getMonth() + 1) + "-" + pad2(dt.getDate());
  }

  function generateDemoData() {
    const today = new Date();
    const bpRecords = [];
    const medLogs = {};

    const meds = [
      {
        id: "med-demo-1",
        name: "Amlodipine (ยาลดความดัน)",
        dose: "5 mg (1 เม็ด)",
        category: "bp",
        slot: "เช้า",
        instruction: "หลังอาหารเช้าทันที",
        active: true
      },
      {
        id: "med-demo-2",
        name: "Losartan (ยาลดความดัน)",
        dose: "50 mg (1 เม็ด)",
        category: "bp",
        slot: "เช้า",
        instruction: "หลังอาหารเช้า",
        active: true
      },
      {
        id: "med-demo-3",
        name: "Atorvastatin (ยาลดไขมัน LDL)",
        dose: "20 mg (1 เม็ด)",
        category: "ldl",
        slot: "ก่อนนอน",
        instruction: "วันละ 1 เม็ด ก่อนนอน",
        active: true
      }
    ];

    // 21 days of realistic morning & evening readings showing gradual improvement
    for (let i = 20; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const dateStr = formatDateISO(d);

      const trendShift = Math.round((i / 20) * 12);
      const mSys = 124 + trendShift + ((i * 7) % 9) - 3;
      const mDia = 78 + Math.round(trendShift * 0.5) + ((i * 3) % 7) - 2;
      const mPulse = 68 + ((i * 5) % 10);

      const mSys2 = mSys - 2;
      const mDia2 = mDia - 1;
      const mPulse2 = mPulse - 1;
      bpRecords.push({
        id: "bp-demo-m-" + dateStr,
        date: dateStr,
        time: "07:30",
        period: "morning",
        sys: Math.round((mSys + mSys2) / 2),
        dia: Math.round((mDia + mDia2) / 2),
        pulse: Math.round((mPulse + mPulse2) / 2),
        measureCount: 2,
        intervalSec: 60,
        readings: [
          { sys: mSys, dia: mDia, pulse: mPulse },
          { sys: mSys2, dia: mDia2, pulse: mPulse2 }
        ],
        arm: "แขนซ้าย (นั่งพัก 5 นาที)",
        symptom: i === 18 ? "ปวดศีรษะ / ตึงท้ายทอย" : "ปกติ ไม่มีอาการ",
        note: i === 18 ? "นอนดึก พักผ่อนน้อย" : "วัดก่อนกินยาเช้า"
      });

      const eSys = 121 + trendShift + ((i * 5) % 8) - 2;
      const eDia = 76 + Math.round(trendShift * 0.4) + ((i * 4) % 6) - 2;
      const ePulse = 72 + ((i * 3) % 9);
      const eSys2 = eSys - 2;
      const eDia2 = eDia - 2;
      const ePulse2 = ePulse - 1;

      bpRecords.push({
        id: "bp-demo-e-" + dateStr,
        date: dateStr,
        time: "20:45",
        period: "evening",
        sys: Math.round((eSys + eSys2) / 2),
        dia: Math.round((eDia + eDia2) / 2),
        pulse: Math.round((ePulse + ePulse2) / 2),
        measureCount: 2,
        intervalSec: 60,
        readings: [
          { sys: eSys, dia: eDia, pulse: ePulse },
          { sys: eSys2, dia: eDia2, pulse: ePulse2 }
        ],
        arm: "แขนซ้าย (นั่งพัก 5 นาที)",
        symptom: "ปกติ ไม่มีอาการ",
        note: "ก่อนเข้านอน"
      });

      medLogs[dateStr] = {
        "med-demo-1": { status: "taken", time: "08:05", note: "" },
        "med-demo-2": { status: "taken", time: "08:05", note: "" },
        "med-demo-3": i === 9
          ? { status: "skipped", time: "22:00", note: "ลืมทานก่อนนอน" }
          : { status: "taken", time: "21:45", note: "" }
      };
    }

    const d90 = new Date(today); d90.setDate(today.getDate() - 90);
    const d45 = new Date(today); d45.setDate(today.getDate() - 45);
    const d7 = new Date(today); d7.setDate(today.getDate() - 7);

    return {
      profile: {
        name: "คุณสมชาย สุขภาพดี (ตัวอย่าง)",
        age: "54 ปี / ชาย",
        hn: "HN 650842",
        doctor: "นพ.ธนากร ใจเย็น (คลินิกอายุรกรรม)",
        conditions: "ความดันโลหิตสูง, ไขมันในเลือด LDL สูง",
        targetSys: 130,
        targetDia: 80,
        targetLdl: 100
      },
      bpRecords: bpRecords,
      medRegimen: meds,
      medLogs: medLogs,
      labRecords: [
        {
          id: "lab-demo-1",
          date: formatDateISO(d90),
          place: "รพ.ประจำตัว",
          ldl: 168,
          tc: 248,
          hdl: 44,
          tg: 180,
          note: "เริ่มทาน Atorvastatin 20 mg"
        },
        {
          id: "lab-demo-2",
          date: formatDateISO(d45),
          place: "รพ.ประจำตัว",
          ldl: 132,
          tc: 210,
          hdl: 47,
          tg: 155,
          note: "LDL ลดลง คุมอาหารมัน/ทอดต่อเนื่อง"
        },
        {
          id: "lab-demo-3",
          date: formatDateISO(d7),
          place: "รพ.ประจำตัว",
          ldl: 108,
          tc: 185,
          hdl: 51,
          tg: 132,
          note: "ใกล้เป้าหมาย <100 mg/dL แล้ว"
        }
      ]
    };
  }

  global.HealthApp = global.HealthApp || {};
  global.HealthApp.Storage = {
    loadStore: loadStore,
    saveStore: saveStore,
    getActiveUser: getActiveUser,
    getUsersList: getUsersList,
    createUser: createUser,
    updateUserMeta: updateUserMeta,
    deleteUser: deleteUser,
    loadData: loadData,
    saveData: saveData,
    defaultData: defaultData,
    generateDemoData: generateDemoData,
    formatDateISO: formatDateISO,
    getThemePref: getThemePref,
    setThemePref: setThemePref
  };
})(window);
