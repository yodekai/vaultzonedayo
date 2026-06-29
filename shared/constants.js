// shared/constants.js — v6.8 (brutalist, varied spars, new weapons, trade room)
'use strict';

const SHARED = {
  TICK_RATE: 60,
  MAX_PLAYERS: 30,
  WORLD: { W: 4160, H: 2920 },
  CAMERA: { W: 800, H: 600 },

  // ── COMMUNITY SPAR COMPLEX — single centralized cluster ──
  SPAR_ROOMS: {
    classicxl: {
      name:'Classic XL', label:'1v1 · 280HP · BIG',
      x:80, y:140, w:500, h:380,
      floor:{x:108,y:168,w:444,h:324},
      spawn:[{x:200,y:280},{x:460,y:280}],
      maxHP:280,
      queueMarker:{x:330,y:560},
      neon:{x:330,y:158,text:'◆ CLASSIC XL ◆',color:'#e0a040',size:13},
      specSeats:[
        {x:180,y:560},{x:240,y:560},{x:330,y:560},{x:420,y:560},{x:480,y:560},
      ],
      queueBoard:{x:200,y:598},
      obstacles:[
        {x:200, y:200, w:40, h:14}, {x:420, y:200, w:40, h:14},
        {x:200, y:380, w:40, h:14}, {x:420, y:380, w:40, h:14},
        {x:310, y:290, w:60, h:14},
      ],
    },
    classic: {
      name:'Classic', label:'1v1',
      x:680, y:140, w:320, h:300,
      floor:{x:708,y:168,w:264,h:244},
      spawn:[{x:760,y:280},{x:920,y:280}],
      maxHP:160,
      queueMarker:{x:840,y:480},
      neon:{x:840,y:158,text:'CLASSIC',color:'#d8d8d8',size:12},
      specSeats:[
        {x:740,y:480},{x:790,y:480},{x:840,y:480},{x:890,y:480},{x:940,y:480},
      ],
      queueBoard:{x:740,y:518},
    },
    classicrect: {
      name:'Classic Rectangle', label:'1v1 · 200HP · long',
      x:1060, y:140, w:460, h:340,
      floor:{x:1088,y:168,w:404,h:284},
      spawn:[{x:1180,y:310},{x:1400,y:310}],
      maxHP:200,
      queueMarker:{x:1290,y:520},
      neon:{x:1290,y:158,text:'▭ CLASSIC RECTANGLE',color:'#d8d8d8',size:12},
      specSeats:[
        {x:1140,y:520},{x:1200,y:520},{x:1290,y:520},{x:1380,y:520},{x:1440,y:520},
      ],
      queueBoard:{x:1140,y:558},
    },
    arena: {
      name:'Arena', label:'4-6 FFA · 1000⌬',
      x:2300, y:140, w:580, h:380,
      floor:{x:2328,y:168,w:524,h:324},
      spawn:[
        {x:2380,y:230},{x:2800,y:230},
        {x:2380,y:430},{x:2800,y:430},
        {x:2590,y:280},{x:2590,y:380},
      ],
      maxHP:180,
      queueMarker:{x:2590,y:560},
      neon:{x:2590,y:158,text:'△ ARENA △',color:'#e0a040',size:14},
      specSeats:[
        {x:2400,y:560},{x:2500,y:560},{x:2590,y:560},{x:2680,y:560},{x:2780,y:560},
      ],
      queueBoard:{x:2440,y:598},
      maxPlayers:6, minPlayers:2,
      showdown:true, // FFA mode
      prize:1000,
      obstacles:[
        {x:2450, y:280, w:14, h:60}, {x:2730, y:280, w:14, h:60},
        {x:2450, y:380, w:14, h:60}, {x:2730, y:380, w:14, h:60},
        {x:2590, y:330, w:40, h:14},
      ],
    },
    twos: {
      name:'2v2', label:'2 vs 2 · wide',
      x:1880, y:140, w:380, h:300,
      floor:{x:1908,y:168,w:324,h:244},
      spawn:[{x:1960,y:240},{x:1960,y:340},{x:2200,y:240},{x:2200,y:340}],
      maxHP:180,
      queueMarker:{x:2070,y:480},
      neon:{x:2070,y:158,text:'2v2',color:'#d8d8d8',size:12},
      specSeats:[
        {x:1960,y:480},{x:2010,y:480},{x:2070,y:480},{x:2130,y:480},{x:2180,y:480},
      ],
      queueBoard:{x:1980,y:518},
    },
    grand: {
      name:'Grand', label:'1v1 · 320HP · OPEN',
      x:2920, y:200, w:520, h:480,
      floor:{x:2948,y:228,w:464,h:424},
      spawn:[{x:3060,y:360},{x:3300,y:360}],
      maxHP:320,
      queueMarker:{x:3180,y:720},
      neon:{x:3180,y:218,text:'◆ GRAND ◆',color:'#80e0c0',size:14},
      specSeats:[
        {x:3000,y:720},{x:3090,y:720},{x:3180,y:720},{x:3270,y:720},{x:3360,y:720},
      ],
      queueBoard:{x:3060,y:758},
      obstacles:[], // intentionally empty — clean open arena
    },
    showdown: {
      name:'Showdown', label:'2-10 player FFA · 2000⌬',
      x:740, y:760, w:1060, h:560,
      floor:{x:768,y:788,w:1004,h:504},
      spawn:[
        {x:820,y:840},{x:1080,y:840},{x:1390,y:840},{x:1700,y:840},
        {x:820,y:1240},{x:1080,y:1240},{x:1390,y:1240},{x:1700,y:1240},
        {x:1270,y:1050},{x:1020,y:1050},
      ],
      obstacles:[
        {x:920, y:940, w:60, h:14},   {x:1560,y:940, w:60, h:14},
        {x:920, y:1160,w:60, h:14},   {x:1560,y:1160,w:60, h:14},
        {x:1110,y:880, w:14, h:60},   {x:1410,y:880, w:14, h:60},
        {x:1110,y:1200,w:14, h:60},   {x:1410,y:1200,w:14, h:60},
        {x:1230,y:1030,w:60, h:30},
        {x:820, y:1030,w:24, h:80},
        {x:1740,y:1030,w:24, h:80},
      ],
      maxHP:200,
      queueMarker:{x:1270,y:1360},
      neon:{x:1280,y:598,text:'⚡ SHOWDOWN ⚡',color:'#e03a30',size:18},
      specSeats:[
        {x:1050,y:1360},{x:1130,y:1360},{x:1210,y:1360},{x:1290,y:1360},{x:1370,y:1360},{x:1450,y:1360},
        {x:740,y:880,side:'west'},{x:740,y:1000,side:'west'},{x:740,y:1120,side:'west'},
        {x:1800,y:880,side:'east'},{x:1800,y:1000,side:'east'},{x:1800,y:1120,side:'east'},
      ],
      queueBoard:{x:1100,y:1400},
      showdown:true,
      maxPlayers:10,
      minPlayers:2,
      prize:2000,
    },
  },

  // ── MAIN LOBBY — brutalist, decentered, accessible ────────────
  LOBBY: {
    x:80, y:1440, w:2960, h:540,
    SPAWN_AREA: { x:1460, y:1640, w:200, h:120 },
    // Vehicle parking station — organized, symmetric, right of start
    PARKING: { x:2000, y:1620, w:520, h:110, bays:6 },
    GUIDE_NPC:  { x:1340, y:1620 },
    SHOP_NPC:   { x:1450, y:1620 },
    SQUAD_NPC:  { x:1560, y:1620 },
    JOB_NPC:    { x:1670, y:1620 },
    PROFILE_NPC:{ x:1780, y:1620 },
    // Ambient decorative NPCs — idle civilians filling empty space (purely visual, no interaction)
    AMBIENT_NPCS: [
      // Below the spar row, in the open band (y:680-1440)
      {x:900,  y:980,  color:'#8a8a92', name:''},
      {x:1240, y:1060, color:'#9a8a7a', name:''},
      {x:1880, y:1000, color:'#7a8a9a', name:''},
      {x:2240, y:1080, color:'#8a7a8a', name:''},
      // Near the casino / trade room (west)
      {x:480,  y:1300, color:'#9a9a8a', name:''},
      // Near the sky lounge (east-central)
      {x:2520, y:1320, color:'#8a9a9a', name:''},
      // Near the water race (far east)
      {x:3340, y:1620, color:'#7a9a8a', name:''},
      {x:3360, y:1820, color:'#9a8a8a', name:''},
    ],
    // Trade NPCs moved into TRADE_ROOM
    BAR_COUNTER: { x:0, y:0, w:0, h:0 }, // removed — replaced by CENTERPIECE
    CENTERPIECE: null, // removed
    BAR_STOOLS: [],
    BOOTHS: [],
    TABLES: [],
    TRADE_TABLES: [],
    WINDOWS: [], // removed (blue rods going across the top)
    NEON_SIGNS: [
      {x:1340,y:1590,text:'GUIDE',color:'#d8d8d8',size:8},
      {x:1450,y:1590,text:'SHOP',color:'#d8d8d8',size:8},
      {x:1560,y:1590,text:'SQUAD',color:'#d8d8d8',size:8},
      {x:1670,y:1590,text:'BAR',color:'#d8d8d8',size:8},
      {x:1780,y:1590,text:'PROFILE',color:'#d8d8d8',size:8},
    ],
    NO_SMOKING_SIGNS: [],
    // Center plaza simplified — single brutalist monolith, NO holo cube
    KIOSKS: [],       // removed clutter
    BILLBOARDS: [],   // removed clutter
    PLAZA_BENCHES: [
      {x:1440, y:1810, w:80, h:14},
      {x:1600, y:1810, w:80, h:14},
    ],
    // Brutalist concrete pillars at the starting plaza (decor, not walls)
    PILLARS: [
      {x:1380, y:1560, w:20, h:20},
      {x:1740, y:1560, w:20, h:20},
      {x:1380, y:1800, w:20, h:20},
      {x:1740, y:1800, w:20, h:20},
    ],
    PK_OPENING: {x:860, y:1976, w:200, h:14},
    SAFE_ZONE: {x:1290, y:1500, w:540, h:340}, // safe bubble around spawn + NPCs
    PK_OPENING_2: {x:2060, y:1976, w:200, h:14},
    ESCALATORS: [], // removed (these were the blue rods going across above the chessboard)
    ESCALATOR: null, // legacy ref removed
    CHESS_TABLE: {x:2840, y:1320, w:40, h:40, hologram:true}, // chess board + 2 seats
    CHESS_SEATS: [{x:2810, y:1340}, {x:2900, y:1340}],
    // Second chess table near spawn (in safe zone) — shared board state
    CHESS_TABLE_SPAWN: {x:1540, y:1505, w:40, h:40, hologram:true},
    CHESS_SEATS_SPAWN: [{x:1510, y:1545}, {x:1590, y:1545}],
    // Glowing ATMs — decorative
    ATMS: [
      {x:1310, y:1520}, {x:1810, y:1520},
    ],
    // Spawn holograms — rotating glowing figures around spawn
    HOLOGRAMS: [], // removed (blue egg-looking glowing things)
    // Big chess sign pointing east toward Sky Lounge
    TOUR_NPC: { x:1460, y:1720, name:'Kade', radius:80 },
    // LED guide-strips on lobby floor — directional wayfinding (user kept these)
    PATH_STRIPS: [
      {x:1558, y:1500, w:4, h:120, color:'#80c8ff', label:'SPARS ↑'},
      {x:1558, y:1860, w:4, h:120, color:'#e03a30', label:'PK ↓'},
      {x:360, y:1668, w:920, h:4, color:'#80c8ff', label:'◀ TRADE'},
      {x:1820, y:1668, w:840, h:4, color:'#80c8ff', label:'LOUNGE ▶'},
      {x:3060, y:1668, w:400, h:4, color:'#80e0c0', label:'RACE ▶'},
    ],
    CHESS_ARROW: {x:1900, y:1700, target:'east'},
    // Glowing floor lamps (yellow halo on dark tiles)
    FLOOR_LAMPS: [
      {x:600,  y:1500}, {x:1000, y:1500},
      {x:2100, y:1500}, {x:2500, y:1500},
      {x:600,  y:1900}, {x:1000, y:1900},
      {x:2100, y:1900}, {x:2500, y:1900},
    ],
    PLANTERS: [], // removed (blue rod lamps)
    SHOP_DISPLAY: null, // removed (random weapon rack)
    MEGACITY: null, // removed (buildings looked slapped on)
    TRADE_OPENING: {x:180, y:1440, w:80, h:14}, // opening in north wall of lobby → trade room
  },

  // ── TRADE ROOM — 4 tables, west of lobby ──────────────────────
  TRADE_ROOM: {
    x:80, y:1180, w:280, h:260,
    floor:{x:108,y:1208,w:224,h:224},
    SPAWN: {x:220, y:1420},
    entry:{x:180, y:1432, w:80, h:14},
    TABLES: [
      {x:120, y:1248, w:60, h:46},
      {x:240, y:1248, w:60, h:46},
      {x:120, y:1336, w:60, h:46},
      {x:240, y:1336, w:60, h:46},
    ],
    TRADE_NPCS: [
      {x:140, y:1228},{x:260, y:1228},
      {x:140, y:1316},{x:260, y:1316},
    ],
    SAFE: true,
    neon:{x:220, y:1198, text:'■ TRADE ■', color:'#e03a30', size:14},
    // Decorative slot machines along east wall
    SLOTS: [
      {x:330, y:1240}, {x:330, y:1290}, {x:330, y:1340}, {x:330, y:1390},
    ],
  },

  // ── UPPER LOUNGE ──────────────────────────────────────────────
  UPPER_LOUNGE: {
    x:2660, y:1180, w:380, h:260,
    SPAWN: {x:2850, y:1420},
    TABLES: [
      {x:2700,y:1248,w:60,h:40},{x:2900,y:1248,w:60,h:40},
      {x:2700,y:1336,w:60,h:40},{x:2900,y:1336,w:60,h:40},
    ],
    LOUNGE_SEATS: [
      {x:2680,y:1248},{x:2780,y:1248},{x:2880,y:1248},{x:2980,y:1248},
      {x:2680,y:1336},{x:2780,y:1336},{x:2880,y:1336},{x:2980,y:1336},
    ],
    BAR: {x:2680, y:1208, w:340, h:10},
    WINDOWS: [
      {x:2680,y:1180,w:120,h:10},{x:2860,y:1180,w:120,h:10},
    ],
    WEAPON_RACKS: [],
    NEON_SIGNS: [
      {x:2850, y:1198, text:'★ SKY LOUNGE ★', color:'#d8d8d8', size:12},
    ],
    ESCALATOR_OPENING: {x:2780, y:1432, w:80, h:14},
    SAFE: true,
    // Decorative props around chess table
    LOUNGE_PROPS: [
      {kind:'coffee', x:2810, y:1320},
      {kind:'coffee', x:2910, y:1320},
      {kind:'cigar',  x:2830, y:1370},
      {kind:'cigar',  x:2890, y:1370},
      {kind:'ashtray',x:2860, y:1410},
      {kind:'newspaper',x:2700, y:1280},
      {kind:'lamp',   x:2700, y:1410},
      {kind:'lamp',   x:3000, y:1410},
    ],
    // Chess sign — big and bold
    CHESS_SIGN: {x:2860, y:1230, text:'♛ CHESS ROOM'},
  },

  // ── PK ZONE — brutalist subway underground ────────────────────
  PK: {
    x:440, y:2000, w:2240, h:440,
    floor:{x:468,y:2028,w:2184,h:384},
    subway:true,
    spawns:[
      {x:580,y:2080},{x:2540,y:2080},{x:580,y:2260},{x:2540,y:2260},
      {x:1020,y:2120},{x:2100,y:2120},{x:1020,y:2360},{x:2100,y:2360},
      {x:1560,y:2200},{x:1340,y:2120},{x:1780,y:2280},
    ],
    entry:{x:860, y:1988, w:200, h:14},
    entry2:{x:2060, y:1988, w:200, h:14},
    vaultEntry:{x:1520, y:2428, w:80, h:14},
    vaultWarp:{x:540, y:2070, w:60, h:60}, // warp pad upper-left → vault
    respawn:3,
    neon:{x:1560,y:2030,text:'⊟ UNDERGROUND ⊟',color:'#e03a30',size:14},
    covers:[
      {x:840,y:2080,w:24,h:60},{x:1240,y:2080,w:24,h:60},{x:1880,y:2080,w:24,h:60},{x:2280,y:2080,w:24,h:60},
      {x:840,y:2300,w:24,h:60},{x:1240,y:2300,w:24,h:60},{x:1880,y:2300,w:24,h:60},{x:2280,y:2300,w:24,h:60},
      {x:1020,y:2200,w:80,h:18},{x:1580,y:2200,w:80,h:18},{x:2100,y:2200,w:80,h:18},
      {x:1420,y:2080,w:140,h:14},{x:1420,y:2360,w:140,h:14},
      {x:620,y:2200,w:40,h:46},{x:2440,y:2200,w:40,h:46},
    ],
    TRACKS: [
      {x:468, y:2155, w:2184, h:14},
      {x:468, y:2295, w:2184, h:14},
    ],
    STATION_SIGNS: [
      {x:720, y:2030, text:'⊟ STATION 7'},
      {x:1560, y:2030, text:'⊟ CENTRAL'},
      {x:2420, y:2030, text:'⊟ EAST'},
    ],
  },

  VAULT_ZONE: {
    x:440, y:2460, w:2240, h:420,
    floor:{x:468,y:2488,w:2184,h:364},
    spawns:[
      {x:580,y:2540},{x:2540,y:2540},{x:580,y:2700},{x:2540,y:2700},
      {x:1020,y:2540},{x:2100,y:2540},{x:1020,y:2700},{x:2100,y:2700},
    ],
    entry:{x:1520, y:2448, w:80, h:14},
    vault:{x:1510, y:2600, w:100, h:100},
    vaultMaxHP: 3000,
    vaultRegenDelay: 10,
    vaultRegenRate: 2,
    respawn: 4,
    neon:{x:1320,y:2480,text:'■ VAULT ■',color:'#e0e0e0',size:18},
    covers:[
      {x:440,y:2540,w:70,h:50},{x:2130,y:2540,w:70,h:50},
      {x:440,y:2700,w:70,h:50},{x:2130,y:2700,w:70,h:50},
      {x:980,y:2520,w:50,h:50},{x:1610,y:2520,w:50,h:50},
      {x:980,y:2700,w:50,h:50},{x:1610,y:2700,w:50,h:50},
      {x:1100,y:2520,w:70,h:24},{x:1450,y:2520,w:70,h:24},
    ],
  },

  // ── WATER RACE — multiplayer race event ──────────────────
  WATER_RACE: {
    // Own dedicated zone east of lobby (off to the right)
    x:3460, y:1480, w:560, h:560,
    floor:{x:3488, y:1508, w:504, h:504},
    queueMarker:{x:3740, y:2080}, // south side of pool
    minPlayers:2,
    maxPlayers:4,
    duration:90,
    prize:500,
    // Race is now VERTICAL — north start, south finish (4 lanes side by side)
    lanes:[
      {x:3540, y:1540}, {x:3620, y:1540}, {x:3700, y:1540}, {x:3780, y:1540},
    ],
    startX:3460,    // (unused — vertical race)
    startY:1540,    // start line y (north)
    finishX:4020,   // (unused)
    finishY:2020,   // finish line y (south)
    orientation:'vertical',
    // SLALOM obstacles — alternating left/right/center forcing zigzag
    obstacles:[
      {x:3540, y:1620, w:30, h:14}, {x:3740, y:1620, w:30, h:14},
      {x:3640, y:1680, w:30, h:14},
      {x:3540, y:1740, w:30, h:14}, {x:3740, y:1740, w:30, h:14},
      {x:3640, y:1800, w:30, h:14},
      {x:3580, y:1860, w:30, h:14}, {x:3700, y:1860, w:30, h:14},
      {x:3640, y:1920, w:30, h:14},
      {x:3540, y:1980, w:30, h:14}, {x:3740, y:1980, w:30, h:14},
    ],
    checkpoints:[
      {y:1720, label:'1/3'},
      {y:1830, label:'2/3'},
      {y:1950, label:'3/3'},
    ],
    speedMul: 0.78,
  },

  PERIMETER:{x:80, y:80, w:4060, h:2820},

  // Feature flags — toggle to re-enable dormant systems
  FEATURE: {
    DISABLE_DASH: true,
    DISABLE_JET:  true,
  },
  BOUNTY: {
    // Killstreak in combat zones → wanted status with escalating bounty
    THRESHOLDS: [
      {streak:5,  amount:100},
      {streak:8,  amount:250},
      {streak:12, amount:500},
      {streak:20, amount:1000},
    ],
  },
  QUESTS: {
    DAILY: [
      {id:'spar_wins',    name:'Win 3 spars',          target:3,  reward:200, type:'spar_win'},
      {id:'pk_kills',     name:'Score 50 PK kills',    target:50, reward:150, type:'pk_kill'},
      {id:'killzone',     name:'Score 10 KZ kills',    target:10, reward:120, type:'kz_kill'},
      {id:'showdown',     name:'Place top 3 Showdown', target:1,  reward:300, type:'showdown_top3'},
      {id:'race_win',     name:'Win 1 water race',     target:1,  reward:250, type:'race_win'},
      {id:'streak5',      name:'Reach 5-kill streak',  target:1,  reward:200, type:'streak5'},
    ],
    DAILY_COUNT: 3,  // 3 random ones rotate per day
  },
  BETTING: {
    AMOUNTS: [50, 100, 250, 500],
    HOUSE_CUT: 0.05, // 5% house edge on payouts
  },
  PLAYER: {
    speed: 175, radius: 13, maxHP: 160,
    accelTime: 0.13, // 0.13s ramp from 0 to full speed (movement weight)
    dashSpeed: 520, dashDuration: 0.13, dashCooldown: 1.2, dashInv: 0.10,
  },

  WEAPONS: {
    // ── CORE KIT ── every weapon has a clear role. High fire-rate = low dmg or slow
    // (dodgeable) bullets. High dmg = slow fire (telegraphed). No OP spam.
    pistol:  {id:'pistol', name:'Sidearm', damage:18, fireRate:3.6, bulletSpeed:430, spread:0.035, magazine:14, reloadTime:1.0, pellets:1, color:'#d8d8d8', reloadSlow:0.92, type:'ranged', bulletStyle:'standard'},
    smg:     {id:'smg',    name:'SMG',     damage:9,  fireRate:11,  bulletSpeed:400, spread:0.085, magazine:30, reloadTime:1.5, pellets:1, color:'#b8b8b8', reloadSlow:0.90, type:'ranged', bulletStyle:'tracer'},
    shotgun: {id:'shotgun',name:'Shotgun', damage:13, fireRate:1.4, bulletSpeed:330, spread:0.28,  magazine:6,  reloadTime:2.3, pellets:6, color:'#a0a0a0', reloadSlow:0.85, type:'ranged', bulletStyle:'pellet'},
    burst:   {id:'burst',  name:'Burst',   damage:13, fireRate:2.4, bulletSpeed:580, spread:0.03,  magazine:24, reloadTime:1.5, pellets:3, color:'#cfcfcf', reloadSlow:0.88, type:'ranged', bulletStyle:'tracer'},
    rifle:   {id:'rifle',  name:'Rifle',   damage:30, fireRate:1.5, bulletSpeed:560, spread:0.012, magazine:8,  reloadTime:2.1, pellets:1, color:'#d0d0d0', reloadSlow:0.85, type:'ranged', bulletStyle:'sharp'},
    marksman:{id:'marksman',name:'Marksman',damage:42,fireRate:1.05,bulletSpeed:700, spread:0.006, magazine:7,  reloadTime:2.0, pellets:1, color:'#80f0e0', reloadSlow:0.82, type:'ranged', bulletStyle:'sharp'},
    sniper:  {id:'sniper', name:'Sniper',  damage:62, fireRate:0.7, bulletSpeed:840, spread:0.003, magazine:5,  reloadTime:2.2, pellets:1, color:'#a0f0ff', reloadSlow:0.78, type:'ranged', bulletStyle:'sharp'},
    // Flak — the "spam" gun: fast fire + decent dmg, but SLOW bullets you can sidestep.
    flak:    {pathStyle:'drift', pathAmp:2, id:'flak', name:'Flak', damage:14, fireRate:6.5, bulletSpeed:255, spread:0.05, magazine:36, reloadTime:1.7, pellets:1, color:'#b8b8c0', reloadSlow:0.88, type:'ranged', bulletStyle:'xglow'},
    // Only melee.
    nunchaku:{id:'nunchaku',name:'Nunchaku',damage:34,fireRate:3.0,range:34, spread:0, magazine:0, reloadTime:0, pellets:0, color:'#d8d8d8', reloadSlow:1.0, type:'melee'},
    // ── SPECIAL GUNS (Spar Shop, coins) — sidegrades, owned-gated, not in default menu ──
    vector:  {id:'vector', name:'Vector', shop:true, damage:11, fireRate:13, bulletSpeed:430, spread:0.07, magazine:34, reloadTime:1.5, pellets:1, color:'#e0e0e8', reloadSlow:0.90, type:'ranged', bulletStyle:'tracer'},
    phantom: {id:'phantom',name:'Phantom',shop:true, damage:34, fireRate:1.3, bulletSpeed:620, spread:0.01, magazine:7,  reloadTime:1.9, pellets:1, color:'#9a9aa8', reloadSlow:0.84, type:'ranged', bulletStyle:'sharp'},
  },
  WEAPON_ORDER:['pistol','smg','shotgun','burst','rifle','marksman','sniper','flak','nunchaku'],
  SHOP_GUNS:['vector','phantom'], // owned-gated; appended to the menu only when purchased

  JETPACK: {
    speedMul: 1.75,
    fuelMax: 1.0,
    drainPerSec: 0.10,   // 10s of full flight
    rechargePerSec: 0.07,  // ~14s to refill
    minActivate: 0.15,   // need at least 15% to start
  },

  BULLET_RADIUS: 4,
  BULLET_LIFETIME: 2.4,
  MATCH_TIMER: 90,
  COUNTDOWN: 0,
  HPBAR_VISIBLE_DURATION: 1.8,

  VEHICLE: {
    speed: 360, radius: 18, ttlMin: 15,
    // Parked in the station right of start (organized, symmetric row)
    spawn:[
      {x:2040,y:1672},{x:2120,y:1672},{x:2200,y:1672},
      {x:2280,y:1672},{x:2360,y:1672},{x:2440,y:1672},
    ],
  },

  ECONOMY: {
    STARTING_COINS: 500,
    SPAR_WIN: 500,
    SHOWDOWN_WIN: 2000,
    PK_KILL: 100,
    KILLZONE_KILL: 50,
    VAULT_KILL: 100,
    VAULT_DAMAGE_REWARD_PER_HP: 0.5,
    SQUAD_CREATE_COST: 200,
    VAULT_OWN_COIN_PER_MIN: 1,
    JOB_DRINK_REWARD: 25,
    JOB_FAIL_PENALTY: 5,
    JOB_SHIFT_DURATION: 60,
    JOB_COOLDOWN: 30,
  },

  // ── SPAR SHOP — coins (earned from spar wins) buy hats + special guns ──
  SHOP_ITEMS: {
    // Hats (cosmetic head gear → equip into the gear slot)
    hat_cap:    {id:'hat_cap',    type:'hat', gear:'cap',    name:'Field Cap',  price:400,  tab:'hats'},
    hat_beret:  {id:'hat_beret',  type:'hat', gear:'beret',  name:'Beret',      price:800,  tab:'hats'},
    hat_bucket: {id:'hat_bucket', type:'hat', gear:'bucket', name:'Bucket',     price:1200, tab:'hats'},
    hat_brim:   {id:'hat_brim',   type:'hat', gear:'brim',   name:'Brim',       price:1600, tab:'hats'},
    // Special guns (sidegrades, not upgrades — unlocked with coins, selectable once owned)
    gun_vector: {id:'gun_vector', type:'gun', weapon:'vector', name:'Vector',  price:3000, tab:'guns'},
    gun_phantom:{id:'gun_phantom',type:'gun', weapon:'phantom',name:'Phantom', price:5000, tab:'guns'},
  },
  SHOP_TABS: [
    {id:'hats', name:'HATS'},
    {id:'guns', name:'SPECIAL GUNS'},
  ],
  // Accessory ladder. Win-gated items unlock by spar wins; shop items unlock via purchase.
  GEAR_LADDER: [
    {id:'none',    label:'NONE'},
    {id:'beanie',  label:'BEANIE',   wins:250},
    {id:'visor',   label:'VISOR',    wins:1000},
    {id:'skimask', label:'SKI MASK', wins:2500},
    {id:'bandana', label:'BANDANA',  wins:5000},
    {id:'cap',     label:'FIELD CAP',shopItem:'hat_cap'},
    {id:'beret',   label:'BERET',    shopItem:'hat_beret'},
    {id:'bucket',  label:'BUCKET',   shopItem:'hat_bucket'},
    {id:'brim',    label:'BRIM',     shopItem:'hat_brim'},
  ],
  EQUIP_SLOTS: ['gear'],

  // Standalone Spar Shop building — top-right, beside the Grand spar (symmetric facade).
  SPAR_SHOP: { x:3560, y:240, w:300, h:320, door:{x:3680, y:540, w:60} },

  // Gun Range — practice firing + hat preview, just below the Spar Shop.
  GUN_RANGE: {
    x:3500, y:640, w:400, h:300,
    // shootable static targets (stationary dummies, no rewards)
    targets:[ {x:3860,y:710}, {x:3860,y:790}, {x:3860,y:870} ],
    // hat-preview mannequins (visual only — see each piece before buying)
    mannequins:[
      {x:3560,y:720,gear:'beanie'}, {x:3620,y:720,gear:'cap'},
      {x:3680,y:720,gear:'beret'},  {x:3560,y:860,gear:'bucket'},
      {x:3620,y:860,gear:'brim'},   {x:3680,y:860,gear:'visor'},
    ],
  },

  // Hourly PK Arena event — top squad by kills wins a coin prize for each member.
  PK_EVENT: { intervalMin:60, durationMin:5, prize:2500, warmupSec:20 },

  SQUAD: { MAX_MEMBERS: 10, VAULT_HOLD_HOURS_FOR_HAT: 300 },

  DIFFICULTY: {
    easy:  {name:'Rookie', reaction:0.34,aimError:0.26,speed:0.70,dodgeChance:0.006,aggression:0.18},
    medium:{name:'Veteran',reaction:0.20,aimError:0.15,speed:0.85,dodgeChance:0.015,aggression:0.30},
    hard:  {name:'Elite',  reaction:0.10,aimError:0.06,speed:0.98,dodgeChance:0.030,aggression:0.48},
  },

  BODY_COLORS:['#3a3a44','#5a3a3a','#3a4a3a','#4a3a4a','#3a4a4a','#5a4a3a','#3a3a5a','#5a4828','#444444','#28384a'],
  ACCENT_COLORS:['#d8d8d8','#e03a30','#a0a0a0','#c8c8c8','#9aa0a8','#b04040','#888888','#e8e8e8','#d04040','#666666'],
  HEAD_COLORS:['#e8c8a0','#e4a888','#c8a878','#f0d0a8','#aa8868','#e8b080','#d09868','#f0d0a0','#b88060','#f0e0c0'],
  HAIR_COLORS:['#1a1a1a','#3a2a1a','#5a2a10','#28284a','#4a3818','#0a0a0a','#5a4018','#3a1818','#48482a','#101010'],

  EMOTES:[
    {key:'gg',text:'GG'},{key:'ez',text:'too easy.'},{key:'lets',text:"let's go!"},
    {key:'hi',text:'sup'},{key:'wow',text:'wow.'},{key:'2step',text:'*2-steps*',dance:true},
  ],

  NAME_BANK:['Cipher','Vex','Kade','Rune','Nox','Lyra','Zael','Sable','Omen','Flick','Dusk','Juno','Axe','Wren','Slate','Nova','Croft','Pixel','Echo','Blaze','Ghost','Riot','Vapor','Onyx','Quill','Talon','Mirage','Drift','Cobra','Saint'],

  GUIDE_LINES:[
    "Welcome to The Vault.",
    "6 spars: Classic (TL), Iron (TR small/240HP),",
    "Melee (TC vs Bot), Blitz (ML narrow), 2v2 (MR), Showdown (C, 10 FFA, 2000⌬).",
    "Walk to a spar's queue pad — F to enter.",
    "Sit on spec seats around a spar to watch.",
    "North-center → TRADE ROOM (4 tables, gift coins).",
    "South openings → PK (subway killzone).",
    "PK → Vault (squad combat, 3000HP vault).",
    "East escalator → Sky Lounge.",
    "1-8 keys = pick weapon. Includes laser + rod gun.",
    "E mounts/dismounts vehicles. Reload + fire mounted.",
  ],

  ANTICHEAT: {
    MAX_INPUTS_PER_SEC: 120,
    MAX_CHAT_PER_SEC: 2,
    MAX_DM_PER_SEC: 4,
    MAX_ACTION_PER_SEC: 8,
    MAX_POS_DIVERGENCE: 80,
  },
};

if (typeof module !== 'undefined') module.exports = SHARED;
