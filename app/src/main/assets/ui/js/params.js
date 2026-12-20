/* ==========================================================================
   params.js —— 图标 / 参数模型 / 模块与工具定义
   界面完全由这份 schema 驱动：改这里即可增删功能。
   ========================================================================== */

/* ---------- 图标 ---------- */
const ICON = {
  light:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4"/></svg>',
  color:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 0 18c1.7 0 2.5-1.3 2.5-2.5 0-1.6-1.2-2.1-1.2-3.3 0-.9.8-1.7 1.8-1.7H17a4 4 0 0 0 4-4c0-3.9-4-6.5-9-6.5z"/><circle cx="7.5" cy="11.5" r="1"/><circle cx="10.5" cy="7.5" r="1"/><circle cx="15" cy="8.5" r="1"/></svg>',
  hsl:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3s6 6.2 6 10.5A6 6 0 0 1 6 13.5C6 9.2 12 3 12 3z"/></svg>',
  curve:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 20V4M4 20h16"/><path d="M4 20c5 0 7-9 16-15"/></svg>',
  palette:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3a9 9 0 1 0 0 18c1.7 0 2.5-1.3 2.5-2.5 0-1.6-1.2-2.1-1.2-3.3 0-.9.8-1.7 1.8-1.7H17a4 4 0 0 0 4-4c0-3.9-4-6.5-9-6.5z"/><circle cx="8" cy="10" r="1"/><circle cx="11" cy="7" r="1"/><circle cx="15" cy="9" r="1"/></svg>',
  select: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="3 3"><circle cx="12" cy="12" r="8"/></svg>',
  crop:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M7 3v14h14"/><path d="M3 7h14v14"/></svg>',
  filter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6h16l-6 7v6l-4-2v-4z"/></svg>',
  more:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><rect x="13" y="13" width="7" height="7" rx="1.5"/></svg>',
  person: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="3.6"/><path d="M5 20c0-3.6 3.1-5.6 7-5.6s7 2 7 5.6z"/></svg>',
  pet:    '<svg viewBox="0 0 24 24" fill="currentColor"><ellipse cx="6.5" cy="10" rx="1.8" ry="2.4"/><ellipse cx="17.5" cy="10" rx="1.8" ry="2.4"/><ellipse cx="9.5" cy="6.5" rx="1.7" ry="2.3"/><ellipse cx="14.5" cy="6.5" rx="1.7" ry="2.3"/><path d="M12 11.5c3 0 5 2.4 5 4.6 0 1.9-1.6 3-3.4 3-1 0-1.2-.4-1.6-.4s-.6.4-1.6.4c-1.8 0-3.4-1.1-3.4-3 0-2.2 2-4.6 5-4.6z"/></svg>',
  sky:    '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="8" cy="9" r="3.4"/><path d="M8.5 18a4 4 0 0 1 .3-8 5 5 0 0 1 9.4 1.6A3.2 3.2 0 0 1 18 18z"/></svg>',
  leaf:   '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M20 4c-8 0-14 3.5-14 10 0 1.4.4 2.6 1 3.6L4 21l1.4 1.4 3-3c1 .5 2.2.8 3.6.8 6.5 0 8-7.2 8-16.2z"/></svg>',
  sun:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/></svg>',
  half:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  drop:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3.5c3.2 3.6 5.5 6.3 5.5 9.2a5.5 5.5 0 0 1-11 0c0-2.9 2.3-5.6 5.5-9.2z"/></svg>',
  layers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
  plus:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg>',
  minus:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8 12h8"/></svg>',
  brush:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M15 4l5 5-9 9H6v-5z"/><path d="M5 20c1.5 0 3-1 3-3"/></svg>',
  line:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 20L20 4"/></svg>',
  shape:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="3 3"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>',
  ring:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-dasharray="3 3"><circle cx="12" cy="12" r="8"/></svg>',
  border: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="4" y="4" width="16" height="16" rx="2"/><rect x="7.5" y="7.5" width="9" height="9" rx="1"/></svg>',
  person2:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="8" r="3.4"/><path d="M5.5 20c0-3.3 2.9-5.2 6.5-5.2s6.5 1.9 6.5 5.2"/></svg>',
  eyedrop:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4l6 6-9.5 9.5H4.5v-6z"/><path d="M12.5 5.5l6 6"/></svg>',
  reset:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v4.5h4.5"/></svg>',
  wb:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="3.2"/><path d="M12 3v2.2M12 18.8V21M3 12h2.2M18.8 12H21M5.6 5.6l1.6 1.6M16.8 16.8l1.6 1.6M5.6 18.4l1.6-1.6M16.8 7.2l1.6-1.6"/></svg>',
  skin:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3c4 0 7 2.6 7 6.4 0 2.4-1 3.6-1 5.6 0 2.6-2.2 6-6 6s-6-3.4-6-6c0-2-1-3.2-1-5.6C5 5.6 8 3 12 3z"/><path d="M9 11h.01M15 11h.01M9.5 15.5c1.5 1 3.5 1 5 0"/></svg>',
  wand:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 20L15 9"/><path d="M17 3v4M15 5h4M19.5 8.5l-1.5 1.5M12 4l.6 1.4L14 6l-1.4.6L12 8l-.6-1.4L10 6l1.4-.6z"/></svg>',
  face:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3c4.4 0 7 3 7 7.5 0 4.6-3 9.5-7 9.5s-7-4.9-7-9.5C5 6 7.6 3 12 3z"/><path d="M9 11.5h1.6M13.4 11.5H15M9.8 15.6c1.4.9 3 .9 4.4 0"/></svg>',
  liquify:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3c2.4 3 3.6 5 3.6 7a3.6 3.6 0 1 1-7.2 0c0-2 1.2-4 3.6-7z"/><path d="M5 17c1.6 2.4 4 3.6 7 3.6s5.4-1.2 7-3.6"/></svg>',
  camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="4"/><path d="M5 8h2l1.5-2h7L17 8h2a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/></svg>',
  link:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 1 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 1 0 5.7 5.7l1-1"/></svg>',
  heal:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="8" width="17" height="9" rx="2"/><path d="M12 10v5M9.5 12.5h5"/></svg>',
  preset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><rect x="4" y="4" width="7" height="7" rx="1.5"/><rect x="13" y="4" width="7" height="7" rx="1.5"/><rect x="4" y="13" width="7" height="7" rx="1.5"/><path d="M16.5 13v7M13 16.5h7"/></svg>',
  star:   '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3.5l2.6 5.3 5.9.9-4.2 4.1 1 5.8-5.3-2.8-5.3 2.8 1-5.8-4.2-4.1 5.9-.9z"/></svg>',
  import: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5"/><path d="M4 18v1.5h16V18"/></svg>',
  export: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5"/><path d="M4 18v1.5h16V18"/></svg>',
  sync:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9a8 8 0 0 1 14-3.5"/><path d="M20 15a8 8 0 0 1-14 3.5"/><path d="M18 3v4h-4"/><path d="M6 21v-4h4"/></svg>',
  history:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/><path d="M12 8v4.5l3 2"/></svg>',
  hand:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 12V6.5a1.5 1.5 0 0 1 3 0V11"/><path d="M11 11V5.5a1.5 1.5 0 0 1 3 0V11"/><path d="M14 11V7a1.5 1.5 0 0 1 3 0v6.5c0 4-2.5 6.5-6 6.5s-5-2-6-5l-1.2-3a1.4 1.4 0 0 1 2.5-1.2L8 13"/></svg>',
  guides: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17"/></svg>',
  ratio:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5.5" width="17" height="13" rx="2"/><path d="M8 9.5h3M8 9.5v3"/></svg>',
  spot:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="7.5"/><circle cx="12" cy="12" r="2.2" fill="currentColor"/></svg>',
  patch:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12c0-4 3-7 7-7s7 3 7 7-3 7-7 7-7-3-7-7z" stroke-dasharray="3 3"/><path d="M9.5 12h5M12 9.5v5"/></svg>',
  stamp:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4.5h6v4a3 3 0 0 1-3 3 3 3 0 0 1-3-3z"/><path d="M6 14.5h12v2.5H6z"/><path d="M5 20.5h14"/></svg>',
  magic:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19L16 8"/><path d="M18 3v4M16 5h4"/><path d="M6 5v3M4.5 6.5h3"/><path d="M19 14v3M17.5 15.5h3"/></svg>',
  cloth:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3.5l4 2.5 4-2.5 4 3-2.5 3v11h-11v-11L4 6.5z"/></svg>',
  fx:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/><circle cx="12" cy="12" r="4.2"/></svg>',
  check:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  sort:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v16M7 20l-3-3M7 20l3-3"/><path d="M17 20V4M17 4l-3 3M17 4l3 3"/></svg>',
  flag:   '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 3h1.6v18H6z"/><path d="M8 4h10l-2.2 4L18 12H8z"/></svg>'
};

/* ---------- 参数定义 ----------
   调色引擎统一吃归一化值，UI 负责映射与显示。 */
const PARAM = {
  exposure:   { label: '曝光',     min: -2,   max: 2,   step: 0.01, def: 0, unit: 'EV', track: 'tr-gray' },
  contrast:   { label: '对比度',   min: -100, max: 100, step: 1,    def: 0, track: 'tr-gray' },
  highlights: { label: '高光',     min: -100, max: 100, step: 1,    def: 0, track: 'tr-lum'  },
  shadows:    { label: '阴影',     min: -100, max: 100, step: 1,    def: 0, track: 'tr-lum'  },
  whites:     { label: '白色',     min: -100, max: 100, step: 1,    def: 0, track: 'tr-gray' },
  blacks:     { label: '黑色',     min: -100, max: 100, step: 1,    def: 0, track: 'tr-gray' },
  clarity:    { label: '清晰度',   min: -100, max: 100, step: 1,    def: 0, track: 'tr-gray' },
  sharpen:    { label: '锐化',     min: 0,    max: 100, step: 1,    def: 0, track: 'tr-gray' },
  temp:       { label: '色温',     min: -100, max: 100, step: 1,    def: 0, track: 'tr-temp' },
  tint:       { label: '色调',     min: -100, max: 100, step: 1,    def: 0, track: 'tr-tint' },
  saturation: { label: '饱和度',   min: -100, max: 100, step: 1,    def: 0, track: 'tr-sat'  },
  vibrance:   { label: '自然饱和度', min: -100, max: 100, step: 1,  def: 0, track: 'tr-sat'  },
  vignette:   { label: '暗角',     min: -100, max: 100, step: 1,    def: 0, track: 'tr-gray' },
  grain:      { label: '颗粒',     min: 0,    max: 100, step: 1,    def: 0, track: 'tr-gray' },
  fade:       { label: '褪色',     min: 0,    max: 100, step: 1,    def: 0, track: 'tr-gray' }
};

/* ---------- HSL 八通道 ---------- */
const HSL_CHANNELS = [
  { id: 'red',     label: '红',   hue: 0,   color: '#ef4444' },
  { id: 'orange',  label: '橙',   hue: 30,  color: '#f97316' },
  { id: 'yellow',  label: '黄',   hue: 60,  color: '#eab308' },
  { id: 'green',   label: '绿',   hue: 120, color: '#22c55e' },
  { id: 'aqua',    label: '青',   hue: 180, color: '#06b6d4' },
  { id: 'blue',    label: '蓝',   hue: 220, color: '#3b82f6' },
  { id: 'purple',  label: '紫',   hue: 280, color: '#a855f7' },
  { id: 'magenta', label: '洋红', hue: 320, color: '#ec4899' }
];

const HSL_AXES = [
  { id: 'hue', label: '色相' },
  { id: 'sat', label: '饱和度' },
  { id: 'lum', label: '明度' }
];

/* ---------- 白平衡预设 ---------- */
const WB_PRESETS = [
  { id: 'daylight', label: '日光',   temp: 0,   tint: 0 },
  { id: 'cloudy',   label: '阴天',   temp: 22,  tint: 0 },
  { id: 'shade',    label: '阴影',   temp: 34,  tint: 0 },
  { id: 'tungsten', label: '钨丝灯', temp: -46, tint: 0 },
  { id: 'fluoro',   label: '荧光灯', temp: -18, tint: -14 }
];

/* ---------- 皮肤引擎参数 ---------- */
const SKIN_PARAM = {
  smooth:     { label: '磨皮',     min: 0, max: 100, step: 1, def: 0,  track: 'tr-skin' },
  unify:      { label: '肤色统一', min: 0, max: 100, step: 1, def: 0,  track: 'tr-skin' },
  brighten:   { label: '提亮',     min: 0, max: 100, step: 1, def: 0,  track: 'tr-gray' },
  radius:     { label: '磨皮范围', min: 4, max: 40,  step: 1, def: 12, track: 'tr-gray' },
  targetHue:  { label: '目标肤色', min: 8, max: 40,  step: 1, def: 22, track: 'tr-hue'  },
  targetSat:  { label: '目标饱和', min: 10, max: 60, step: 1, def: 34, track: 'tr-sat'  }
};

function defaultSkin() {
  return {
    enabled: false,
    smooth: 0, unify: 0, brighten: 0, radius: 12,
    detailKeep: 0.45, targetHue: 22, targetSat: 0.34,
    heal: 100, mask: null, maskKey: null
  };
}

/* ---------- 右侧功能区：七大模块（像素蛋糕顺序） ---------- */
const MODULES = [
  { id: 'preset',   label: '预设', icon: 'preset'   },
  { id: 'compose',  label: '构图', icon: 'crop'     },
  { id: 'color',    label: '色彩', icon: 'palette'  },
  { id: 'portrait', label: '人像', icon: 'face'     },
  { id: 'cloth',    label: '衣物', icon: 'cloth'    },
  { id: 'liquify',  label: '液化', icon: 'liquify'  },
  { id: 'repair',   label: '修复', icon: 'heal'     }
];

/* ---------- 左侧工具栏 ---------- */
const TOOLS = [
  { id: 'zoom',    label: '比例',   icon: 'ratio',  act: 'zoom-menu' },
  { id: 'hand',    label: '抓手',   icon: 'hand',   tool: 'hand' },
  { id: 'guides',  label: '参考线', icon: 'guides', act: 'toggle-guides' },
  { sep: true },
  { id: 'liquify', label: '液化',   icon: 'liquify', module: 'liquify' },
  { id: 'spot',    label: '污点',   icon: 'spot',   module: 'repair', tool: 'heal' },
  { id: 'patch',   label: '修补',   icon: 'patch',  module: 'repair', tool: 'patch' },
  { id: 'stamp',   label: '图章',   icon: 'stamp',  module: 'repair', tool: 'clone' },
  { id: 'magic',   label: '消除',   icon: 'magic',  module: 'repair', tool: 'magic' },
  { sep: true },
  { id: 'reset',   label: '重置',   icon: 'reset',  act: 'reset-menu' },
  { id: 'preset',  label: '预设',   icon: 'preset', module: 'preset' }
];

/* ---------- 创意页（AI 工具箱） ----------
   local=true 表示本版本已用本地算法实现；否则需要云端大模型，未接入。 */
const CREATIVE = [
  { t: 'AI 追色',       d: '从样片图提取色彩统计，自动生成调色参数。', local: true,  go: 'color' },
  { t: 'AI 挑图',       d: '按清晰度、曝光、对比自动评分并标记精选。', local: true,  go: 'lib' },
  { t: '智能消除',     d: '自动检测皮肤瑕疵点并做低频填充修复。',     local: true,  go: 'repair' },
  { t: '创成式填充',   d: '按提示词生成画面内容。',                   local: false },
  { t: 'AI 祛路人',     d: '识别并移除画面中的路人。',                 local: false },
  { t: 'AI 补光',       d: '模拟补光灯效果，重塑人物光比。',           local: false },
  { t: 'AI 换天气',     d: '替换天空与整体环境光照。',                 local: false },
  { t: 'AI 祛体毛',     d: '自动识别并去除体毛。',                     local: false },
  { t: 'AI 腹部重塑',   d: '重塑腹部与腰线。',                         local: false },
  { t: '老照片修复',   d: '修复划痕、噪点并提升分辨率。',             local: false },
  { t: '面部提拉',     d: '基于人脸骨骼点做微整形级瘦脸。',           local: false },
  { t: '完美表情',     d: '调整闭眼、嘴角等表情问题。',               local: false }
];

/* ---------- 默认调色状态 ---------- */
function defaultAdjust() {
  const s = { wbPreset: null, skinProtect: false, hslChannel: 'red' };
  for (const k in PARAM) s[k] = PARAM[k].def;
  s.hsl = {};
  HSL_CHANNELS.forEach(c => { s.hsl[c.id] = { hue: 0, sat: 0, lum: 0 }; });
  s.curve = {
    rgb: [[0, 0], [1, 1]],
    r:   [[0, 0], [1, 1]],
    g:   [[0, 0], [1, 1]],
    b:   [[0, 0], [1, 1]]
  };
  s.curveChannel = 'rgb';
  return s;
}

function cloneAdjust(a) { return JSON.parse(JSON.stringify(a)); }

/* ---------- 色标 ---------- */
const COLOR_MARKS = [
  { id: 'none', label: '无',   color: 'transparent' },
  { id: 'red',  label: '红',   color: '#e5484d' },
  { id: 'yellow', label: '黄', color: '#f5c518' },
  { id: 'green', label: '绿',  color: '#4ade80' },
  { id: 'blue', label: '蓝',   color: '#3a7bfd' },
  { id: 'purple', label: '紫', color: '#a855f7' }
];

const FLAGS = [
  { id: 'none', label: '无标记' },
  { id: 'pick', label: '选取' },
  { id: 'reject', label: '排除' }
];
