/* ==========================================================================
   presets.js —— 预设库（方案要求：两层结构 + 四维标签，20+ 起步）
   皮肤/几何层  { smooth, unify, brighten, detailKeep, targetHue, targetSat, radius, liquify }
   调色层      { exposure, contrast, highlights, shadows, whites, blacks,
                 temp, tint, saturation, vibrance, hsl:{channel:{hue,sat,lum}}, curve }
   套用时两层独立叠加，可分别调强度。
   ========================================================================== */

const PRESET_TAGS = {
  theme:   ['人像', '风光', '街拍', '美食', '宠物', '建筑', '夜景', '静物'],
  style:   ['通透', '胶片', '日系', '浓郁', '黑白', '清冷', '暖调', '奶油'],
  strength:['轻', '中', '重'],
  skin:    ['通用', '冷白', '暖黄', '小麦']
};

function P_(theme, style, strength, skin, color, skinLayer, liquify) {
  return { theme, style, strength, skin, color: color || {}, skinLayer: skinLayer || null, liquify: liquify || null };
}

/* 24 套预设 */
const PRESETS = [
  P_('人像', '通透', '中', '通用',
    { exposure: 0.12, contrast: 6, highlights: -14, shadows: 16, whites: 6, temp: 4, tint: 2,
      saturation: 4, vibrance: 12, hsl: { orange: { sat: -8, lum: 8 }, red: { sat: -6, lum: 4 } } },
    { smooth: 55, unify: 35, brighten: 10, detailKeep: 0.45, targetHue: 22, targetSat: 0.34, radius: 12 }),

  P_('人像', '日系', '轻', '冷白',
    { exposure: 0.22, contrast: -16, highlights: -22, shadows: 22, blacks: 16, whites: -8,
      temp: -6, tint: 4, saturation: -12, vibrance: 6 },
    { smooth: 62, unify: 42, brighten: 16, detailKeep: 0.4, targetHue: 18, targetSat: 0.28, radius: 14 }),

  P_('人像', '奶油', '中', '暖黄',
    { exposure: 0.16, contrast: -10, highlights: -18, shadows: 18, temp: 10, tint: 4,
      saturation: -6, vibrance: 10, hsl: { orange: { sat: -4, lum: 10 }, yellow: { sat: -10, lum: 6 } } },
    { smooth: 58, unify: 38, brighten: 12, detailKeep: 0.42, targetHue: 24, targetSat: 0.33, radius: 13 }),

  P_('人像', '胶片', '中', '通用',
    { exposure: 0.06, contrast: 16, highlights: -20, shadows: 12, blacks: 10, whites: -8,
      temp: 8, tint: 2, saturation: -10, vibrance: 4,
      curve: { rgb: [[0, 0.02], [0.25, 0.22], [0.75, 0.8], [1, 0.97]] } },
    { smooth: 40, unify: 22, brighten: 6, detailKeep: 0.55, targetHue: 22, targetSat: 0.36, radius: 10 }),

  P_('人像', '黑白', '重', '通用',
    { contrast: 26, highlights: -10, shadows: 10, saturation: -100, blacks: 6, whites: 10 },
    { smooth: 48, unify: 0, brighten: 6, detailKeep: 0.5, radius: 12 }),

  P_('风光', '通透', '中', '通用',
    { exposure: 0.08, contrast: 12, highlights: -24, shadows: 20, whites: 10, blacks: -6,
      temp: 2, tint: -2, saturation: 10, vibrance: 22,
      hsl: { blue: { sat: 18, lum: -4 }, green: { sat: 10, lum: 4 } } }),

  P_('风光', '浓郁', '重', '通用',
    { exposure: 0.04, contrast: 22, highlights: -28, shadows: 12, whites: 8, blacks: -10,
      temp: 8, saturation: 26, vibrance: 20,
      hsl: { blue: { sat: 26, lum: -8 }, orange: { sat: 16 }, green: { sat: 14, lum: -4 } } }),

  P_('风光', '清冷', '中', '通用',
    { exposure: 0.02, contrast: 10, highlights: -18, shadows: 18, temp: -18, tint: 6,
      saturation: -6, vibrance: 12, hsl: { blue: { sat: 14, hue: -6 }, aqua: { sat: 12 } } }),

  P_('风光', '胶片', '中', '通用',
    { exposure: 0.04, contrast: 14, highlights: -24, shadows: 14, blacks: 12, whites: -10,
      temp: 10, tint: 4, saturation: -14, vibrance: 6,
      curve: { rgb: [[0, 0.03], [0.3, 0.26], [0.7, 0.76], [1, 0.96]] } }),

  P_('街拍', '胶片', '重', '通用',
    { exposure: -0.04, contrast: 28, highlights: -16, shadows: -4, blacks: 14, whites: -6,
      temp: 6, tint: 6, saturation: -18, vibrance: 2,
      curve: { rgb: [[0, 0.04], [0.2, 0.15], [0.8, 0.86], [1, 0.97]] } }),

  P_('街拍', '清冷', '轻', '通用',
    { exposure: 0.02, contrast: 8, highlights: -12, shadows: 14, temp: -14, tint: 4,
      saturation: -16, vibrance: 6, hsl: { blue: { sat: 10 }, orange: { sat: -10 } } }),

  P_('街拍', '黑白', '重', '通用',
    { contrast: 34, highlights: -8, shadows: -6, blacks: 12, whites: 12, saturation: -100,
      curve: { rgb: [[0, 0.02], [0.35, 0.28], [0.7, 0.8], [1, 0.99]] } }),

  P_('美食', '暖调', '中', '通用',
    { exposure: 0.1, contrast: 10, highlights: -12, shadows: 14, temp: 16, tint: 4,
      saturation: 14, vibrance: 16, hsl: { orange: { sat: 14, lum: 4 }, red: { sat: 10 }, yellow: { sat: 8 } } }),

  P_('美食', '奶油', '轻', '通用',
    { exposure: 0.18, contrast: -8, highlights: -16, shadows: 18, temp: 10,
      saturation: 2, vibrance: 12, hsl: { orange: { sat: 6, lum: 8 } } }),

  P_('美食', '浓郁', '重', '通用',
    { exposure: 0.02, contrast: 20, highlights: -14, shadows: 6, temp: 12, saturation: 24, vibrance: 18,
      hsl: { red: { sat: 18 }, orange: { sat: 16 }, yellow: { sat: 12 } } }),

  P_('宠物', '暖调', '中', '通用',
    { exposure: 0.14, contrast: 6, highlights: -14, shadows: 16, temp: 12, tint: 2,
      saturation: 10, vibrance: 16, hsl: { orange: { sat: 10, lum: 6 }, yellow: { sat: 8 } } }),

  P_('宠物', '日系', '轻', '通用',
    { exposure: 0.2, contrast: -14, highlights: -20, shadows: 20, blacks: 14,
      temp: -4, saturation: -10, vibrance: 8 }),

  P_('建筑', '清冷', '中', '通用',
    { exposure: 0.02, contrast: 18, highlights: -16, shadows: 10, temp: -12, tint: 2,
      saturation: -10, vibrance: 8, hsl: { blue: { sat: 12, lum: -4 } } }),

  P_('建筑', '黑白', '中', '通用',
    { contrast: 30, highlights: -6, shadows: 4, blacks: 10, whites: 14, saturation: -100 }),

  P_('夜景', '清冷', '中', '通用',
    { exposure: 0.16, contrast: 14, highlights: -20, shadows: 22, blacks: -4, temp: -10, tint: 6,
      saturation: 6, vibrance: 14, hsl: { blue: { sat: 16, lum: 6 }, purple: { sat: 10 } } }),

  P_('夜景', '暖调', '中', '通用',
    { exposure: 0.12, contrast: 12, highlights: -18, shadows: 20, temp: 14, tint: 4,
      saturation: 10, vibrance: 14, hsl: { orange: { sat: 14, lum: 6 }, yellow: { sat: 10 } } }),

  P_('静物', '奶油', '轻', '通用',
    { exposure: 0.14, contrast: -10, highlights: -14, shadows: 16, temp: 6,
      saturation: -6, vibrance: 10 }),

  P_('静物', '胶片', '中', '通用',
    { exposure: 0.02, contrast: 16, highlights: -18, shadows: 12, blacks: 12,
      temp: 8, saturation: -12, vibrance: 6,
      curve: { rgb: [[0, 0.03], [0.3, 0.25], [0.7, 0.78], [1, 0.96]] } }),

  P_('人像', '浓郁', '重', '小麦',
    { exposure: 0.02, contrast: 16, highlights: -16, shadows: 10, temp: 12, tint: 4,
      saturation: 14, vibrance: 12, hsl: { orange: { sat: 10, lum: 4 }, red: { sat: 8 } } },
    { smooth: 45, unify: 28, brighten: 4, detailKeep: 0.5, targetHue: 26, targetSat: 0.42, radius: 11 })
];

/* 自动编号与名称 */
PRESETS.forEach((p, i) => {
  p.id = 'p' + String(i + 1).padStart(2, '0');
  p.name = p.theme + '·' + p.style;
});

/* 预设强度缩放：把调色层相对默认值按 k 倍应用 */
function scaleColorLayer(color, k) {
  const out = {};
  for (const key in color) {
    const v = color[key];
    if (key === 'hsl') {
      out.hsl = {};
      for (const ch in v) {
        out.hsl[ch] = { hue: (v[ch].hue || 0) * k, sat: (v[ch].sat || 0) * k, lum: (v[ch].lum || 0) * k };
      }
    } else if (key === 'curve') {
      out.curve = v;
    } else if (typeof v === 'number') {
      out[key] = v * k;
    }
  }
  return out;
}

function scaleSkinLayer(sk, k) {
  if (!sk) return null;
  const o = { ...sk };
  ['smooth', 'unify', 'brighten'].forEach(key => { if (o[key] != null) o[key] = Math.round(o[key] * k); });
  if (o.detailKeep != null) o.detailKeep = 1 - (1 - o.detailKeep) * k;
  return o;
}

function presetById(id) { return PRESETS.find(p => p.id === id) || null; }
