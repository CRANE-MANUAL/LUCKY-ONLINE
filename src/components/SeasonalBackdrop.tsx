import React, { useMemo } from 'react';
import { getSiteTheme, SiteThemeId } from '../lib/siteThemes';

interface ParticleSpec {
  id: number;
  leftPct: number;
  topPct: number;
  size: number;
  delaySec: number;
  durationSec: number;
  opacity: number;
  colorIndex: number;
  driftPx: number;
}

function buildParticles(count: number, seedOffset: number): ParticleSpec[] {
  const list: ParticleSpec[] = [];
  for (let i = 0; i < count; i++) {
    const s1 = Math.sin((i + 1 + seedOffset) * 12.9898) * 43758.5453;
    const r1 = s1 - Math.floor(s1);
    const s2 = Math.sin((i + 1 + seedOffset) * 78.233) * 12345.6789;
    const r2 = s2 - Math.floor(s2);
    const s3 = Math.sin((i + 1 + seedOffset) * 45.164) * 98765.4321;
    const r3 = s3 - Math.floor(s3);
    list.push({
      id: i,
      leftPct: r1 * 100,
      topPct: r2 * 100,
      size: 5 + r3 * 7,
      delaySec: -(r2 * 14),
      durationSec: 8 + r1 * 9,
      opacity: 0.34 + r3 * 0.48,
      colorIndex: i,
      driftPx: (r3 - 0.5) * 48,
    });
  }
  return list;
}

/**
 * Distinct custom SVG illustration rendered on the Home seasonal hero banner
 * (and previewed inside the Admin Design tab) for all 24 site themes.
 */
export function SeasonalIllustration({
  themeId,
  className = 'w-24 h-24',
}: {
  themeId: SiteThemeId;
  className?: string;
}) {
  switch (themeId) {
    case 'new_year':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Rising sun */}
          <circle cx="70" cy="60" r="34" fill="#ef4444" />
          <g stroke="#fde047" strokeWidth="3" strokeLinecap="round" opacity="0.85">
            <line x1="70" y1="10" x2="70" y2="20" />
            <line x1="34" y1="22" x2="41" y2="29" />
            <line x1="106" y1="22" x2="99" y2="29" />
            <line x1="18" y1="54" x2="28" y2="54" />
            <line x1="122" y1="54" x2="112" y2="54" />
          </g>
          {/* Mt. Fuji */}
          <polygon points="10,108 70,38 130,108" fill="#1e3a8a" />
          <polygon points="70,38 51,60 61,57 70,65 79,57 89,60" fill="#f8fafc" />
          {/* Golden clouds */}
          <path d="M6,96 Q18,88 30,96 Q42,88 54,96 L54,104 L6,104 Z" fill="#fbbf24" opacity="0.92" />
          <path d="M90,98 Q104,90 116,98 Q126,92 136,98 L136,106 L90,106 Z" fill="#fbbf24" opacity="0.92" />
          {/* Mini Kagami mochi */}
          <ellipse cx="104" cy="96" rx="13" ry="7" fill="#fffbeb" stroke="#d97706" strokeWidth="1" />
          <ellipse cx="104" cy="87" rx="9" ry="5.5" fill="#fffbeb" stroke="#d97706" strokeWidth="1" />
          <circle cx="104" cy="79" r="4" fill="#f97316" />
          <path d="M104,75 Q108,71 110,74" stroke="#22c55e" strokeWidth="2" fill="none" />
          {/* Small pine kadomatsu left */}
          <rect x="20" y="76" width="5" height="22" rx="1" fill="#84cc16" />
          <rect x="26" y="70" width="5" height="28" rx="1" fill="#65a30d" />
          <rect x="32" y="78" width="5" height="20" rx="1" fill="#84cc16" />
          <rect x="17" y="92" width="23" height="14" rx="2" fill="#dc2626" stroke="#fbbf24" strokeWidth="1.5" />
          <line x1="17" y1="99" x2="40" y2="99" stroke="#fbbf24" strokeWidth="2" />
        </svg>
      );

    case 'christmas':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Glowing star */}
          <polygon points="70,8 74,20 87,20 76,27 80,39 70,31 60,39 64,27 53,20 66,20" fill="#fde047" />
          {/* Tree tiers */}
          <polygon points="70,24 44,58 96,58" fill="#16a34a" />
          <polygon points="70,42 36,78 104,78" fill="#15803d" />
          <polygon points="70,60 28,98 112,98" fill="#166534" />
          <rect x="61" y="98" width="18" height="14" rx="2" fill="#78350f" />
          {/* Garland */}
          <path d="M48,54 Q70,66 92,54" stroke="#fde047" strokeWidth="2" fill="none" />
          <path d="M38,74 Q70,88 102,74" stroke="#fde047" strokeWidth="2" fill="none" />
          {/* Ornaments */}
          <circle cx="62" cy="48" r="4.5" fill="#ef4444" />
          <circle cx="79" cy="52" r="4" fill="#fbbf24" />
          <circle cx="52" cy="70" r="4.5" fill="#38bdf8" />
          <circle cx="88" cy="68" r="4.5" fill="#ef4444" />
          <circle cx="48" cy="90" r="5" fill="#f43f5e" />
          <circle cx="72" cy="86" r="4.5" fill="#fde047" />
          <circle cx="94" cy="90" r="4.5" fill="#60a5fa" />
          {/* Gift box */}
          <rect x="92" y="92" width="24" height="20" rx="2" fill="#dc2626" />
          <rect x="101" y="92" width="6" height="20" fill="#fde047" />
          <rect x="92" y="99" width="24" height="5" fill="#fde047" />
          {/* Snow flakes */}
          <circle cx="24" cy="30" r="3" fill="#fff" opacity="0.9" />
          <circle cx="118" cy="42" r="2.5" fill="#fff" opacity="0.85" />
          <circle cx="20" cy="66" r="2" fill="#e0f2fe" opacity="0.8" />
        </svg>
      );

    case 'halloween':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Full moon */}
          <circle cx="96" cy="36" r="24" fill="#fef08a" opacity="0.9" />
          {/* Bats */}
          <path d="M18,28 Q26,20 32,28 Q38,20 46,28 Q38,30 32,34 Q26,30 18,28 Z" fill="#1e1b4b" />
          <path d="M74,22 Q80,16 84,22 Q88,16 94,22 Q88,24 84,27 Q80,24 74,22 Z" fill="#1e1b4b" />
          {/* Jack o lantern */}
          <rect x="64" y="42" width="12" height="14" rx="3" fill="#15803d" transform="rotate(-8 70 49)" />
          <ellipse cx="48" cy="80" rx="22" ry="26" fill="#ea580c" />
          <ellipse cx="92" cy="80" rx="22" ry="26" fill="#ea580c" />
          <ellipse cx="70" cy="80" rx="24" ry="28" fill="#f97316" />
          {/* Glowing eyes & grin */}
          <polygon points="54,70 64,70 59,59" fill="#fef08a" />
          <polygon points="76,70 86,70 81,59" fill="#fef08a" />
          <polygon points="67,79 73,79 70,73" fill="#fef08a" />
          <path d="M50,86 Q70,104 90,86 L84,84 L79,90 L74,85 L70,91 L66,85 L61,90 L56,84 Z" fill="#fef08a" />
          {/* Purple stars */}
          <circle cx="24" cy="64" r="3" fill="#c084fc" />
          <circle cx="118" cy="68" r="3.5" fill="#d8b4fe" />
        </svg>
      );

    case 'sakura':
    case 'sakura_gold':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Branch */}
          <path d="M4,86 Q44,64 134,30" stroke="#78350f" strokeWidth="6" fill="none" strokeLinecap="round" />
          <path d="M58,64 Q74,40 94,20" stroke="#78350f" strokeWidth="4" fill="none" strokeLinecap="round" />
          {/* Big Sakura blossoms */}
          {[
            [42, 62, 18],
            [86, 44, 21],
            [114, 62, 14],
            [70, 28, 13],
            [30, 34, 12],
          ].map(([cx, cy, r], idx) => (
            <g key={idx} transform={`translate(${cx},${cy})`}>
              {[0, 72, 144, 216, 288].map((deg) => (
                <ellipse
                  key={deg}
                  cx="0"
                  cy={-r * 0.55}
                  rx={r * 0.36}
                  ry={r * 0.52}
                  fill={idx % 2 === 0 ? '#f9a8d4' : '#fbcfe8'}
                  transform={`rotate(${deg})`}
                />
              ))}
              <circle cx="0" cy="0" r={r * 0.22} fill={themeId === 'sakura_gold' ? '#fbbf24' : '#f43f5e'} />
            </g>
          ))}
          {/* Falling petals */}
          <ellipse cx="32" cy="96" rx="6" ry="3.5" fill="#f9a8d4" transform="rotate(-25 32 96)" />
          <ellipse cx="96" cy="96" rx="5.5" ry="3" fill="#fbcfe8" transform="rotate(30 96 96)" />
        </svg>
      );

    case 'valentine':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Chocolate bar */}
          <rect x="26" y="42" width="54" height="64" rx="7" fill="#5c2d16" transform="rotate(-10 53 74)" stroke="#3e1c0a" strokeWidth="2" />
          <rect x="34" y="50" width="16" height="16" rx="2" fill="#7c3f20" transform="rotate(-10 42 58)" />
          <rect x="54" y="46" width="16" height="16" rx="2" fill="#7c3f20" transform="rotate(-10 62 54)" />
          <rect x="37" y="70" width="16" height="16" rx="2" fill="#7c3f20" transform="rotate(-10 45 78)" />
          <rect x="57" y="66" width="16" height="16" rx="2" fill="#7c3f20" transform="rotate(-10 65 74)" />
          {/* Big heart */}
          <path d="M88,100 C88,100 50,74 50,48 C50,34 62,24 74,24 C81,24 86,28 88,33 C90,28 95,24 102,24 C114,24 126,34 126,48 C126,74 88,100 88,100 Z" fill="#f43f5e" stroke="#fecdd3" strokeWidth="2.5" />
          <path d="M68,40 Q74,34 80,38" stroke="#ffe4e6" strokeWidth="3" fill="none" strokeLinecap="round" />
          {/* Ribbon bow */}
          <path d="M74,80 L102,80" stroke="#fde047" strokeWidth="4" strokeLinecap="round" />
          <circle cx="88" cy="80" r="4.5" fill="#fde047" />
        </svg>
      );

    case 'white_day':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Blue gift box */}
          <rect x="38" y="48" width="64" height="54" rx="8" fill="#0ea5e9" stroke="#e0f2fe" strokeWidth="2" />
          <rect x="64" y="48" width="12" height="54" fill="#e0f2fe" />
          <rect x="32" y="38" width="76" height="16" rx="5" fill="#38bdf8" stroke="#e0f2fe" strokeWidth="2" />
          {/* Bow */}
          <ellipse cx="56" cy="30" rx="14" ry="9" fill="#e0f2fe" transform="rotate(-18 56 30)" />
          <ellipse cx="84" cy="30" rx="14" ry="9" fill="#e0f2fe" transform="rotate(18 84 30)" />
          <circle cx="70" cy="36" r="6" fill="#7dd3fc" />
          {/* Diamonds */}
          <polygon points="22,30 28,22 34,30 28,38" fill="#bae6fd" />
          <polygon points="108,26 115,16 122,26 115,36" fill="#e0f2fe" />
        </svg>
      );

    case 'setsubun':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Oni face */}
          <polygon points="44,36 54,12 62,34" fill="#fde047" />
          <polygon points="96,36 86,12 78,34" fill="#fde047" />
          <circle cx="70" cy="64" r="36" fill="#dc2626" />
          {/* Curly hair */}
          <circle cx="48" cy="38" r="11" fill="#facc15" />
          <circle cx="64" cy="33" r="11" fill="#eab308" />
          <circle cx="80" cy="33" r="11" fill="#facc15" />
          <circle cx="94" cy="38" r="11" fill="#eab308" />
          {/* Eyes & mouth */}
          <circle cx="56" cy="60" r="6.5" fill="#fff" />
          <circle cx="56" cy="60" r="3" fill="#18181b" />
          <circle cx="84" cy="60" r="6.5" fill="#fff" />
          <circle cx="84" cy="60" r="3" fill="#18181b" />
          <path d="M52,78 Q70,92 88,78" fill="#18181b" stroke="#fff" strokeWidth="1.5" />
          <polygon points="56,78 60,84 64,78" fill="#fff" />
          <polygon points="76,78 80,84 84,78" fill="#fff" />
          {/* Flying beans */}
          <ellipse cx="22" cy="70" rx="5" ry="3.5" fill="#fde68a" />
          <ellipse cx="118" cy="54" rx="5" ry="3.5" fill="#fde68a" />
          <ellipse cx="114" cy="84" rx="4.5" ry="3" fill="#fcd34d" />
        </svg>
      );

    case 'hinamatsuri':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Hishimochi diamond cake */}
          <polygon points="70,18 110,48 70,78 30,48" fill="#f9a8d4" />
          <polygon points="70,36 110,66 70,96 30,66" fill="#f8fafc" />
          <polygon points="70,54 110,84 70,112 30,84" fill="#4ade80" />
          <polygon points="70,18 110,48 70,78 30,48" fill="#f472b6" opacity="0.88" />
          {/* Peach flowers */}
          {[
            [26, 30],
            [114, 30],
          ].map(([x, y], i) => (
            <g key={i} transform={`translate(${x},${y})`}>
              {[0, 72, 144, 216, 288].map((deg) => (
                <ellipse key={deg} cx="0" cy="-8" rx="5" ry="7" fill="#fbcfe8" transform={`rotate(${deg})`} />
              ))}
              <circle cx="0" cy="0" r="3.5" fill="#facc15" />
            </g>
          ))}
        </svg>
      );

    case 'golden_week':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Pole */}
          <rect x="26" y="14" width="5" height="96" rx="2" fill="#d97706" />
          <circle cx="28.5" cy="14" r="5" fill="#fde047" />
          {/* Koinobori 1 */}
          <path d="M31,28 L108,28 L96,42 L108,56 L31,56 Z" fill="#ef4444" />
          <circle cx="46" cy="40" r="4.5" fill="#fff" />
          <circle cx="46" cy="40" r="2.2" fill="#18181b" />
          <path d="M62,28 Q72,42 62,56 M76,28 Q86,42 76,56" stroke="#fde047" strokeWidth="2.5" fill="none" />
          {/* Koinobori 2 */}
          <path d="M31,64 L96,64 L86,76 L96,88 L31,88 Z" fill="#10b981" />
          <circle cx="44" cy="74" r="4" fill="#fff" />
          <circle cx="44" cy="74" r="2" fill="#18181b" />
          <path d="M58,64 Q66,76 58,88 M72,64 Q80,76 72,88" stroke="#a7f3d0" strokeWidth="2.5" fill="none" />
        </svg>
      );

    case 'rainy_season':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Hydrangea leaves */}
          <ellipse cx="42" cy="84" rx="22" ry="12" fill="#16a34a" transform="rotate(-24 42 84)" />
          <ellipse cx="98" cy="84" rx="22" ry="12" fill="#15803d" transform="rotate(24 98 84)" />
          {/* Hydrangea cluster */}
          {[
            [70, 50, '#818cf8'],
            [50, 58, '#60a5fa'],
            [90, 58, '#a78bfa'],
            [60, 74, '#38bdf8'],
            [80, 74, '#818cf8'],
            [70, 62, '#c7d2fe'],
            [70, 36, '#7dd3fc'],
          ].map(([cx, cy, color], i) => (
            <g key={i} transform={`translate(${cx},${cy})`}>
              <circle cx="0" cy="-7" r="7" fill={String(color)} />
              <circle cx="7" cy="0" r="7" fill={String(color)} />
              <circle cx="0" cy="7" r="7" fill={String(color)} />
              <circle cx="-7" cy="0" r="7" fill={String(color)} />
              <circle cx="0" cy="0" r="2.5" fill="#fef08a" />
            </g>
          ))}
          {/* Rain drops */}
          <path d="M24,22 Q18,32 24,36 Q30,32 24,22 Z" fill="#7dd3fc" />
          <path d="M116,28 Q110,38 116,42 Q122,38 116,28 Z" fill="#93c5fd" />
        </svg>
      );

    case 'tanabata':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Milky way diagonal glow */}
          <path d="M8,108 Q70,60 132,14" stroke="#60a5fa" strokeWidth="20" opacity="0.22" strokeLinecap="round" fill="none" />
          {/* Bamboo */}
          <path d="M26,112 Q32,64 56,16" stroke="#22c55e" strokeWidth="4.5" fill="none" />
          {/* Wish strips (Tanzaku) */}
          <rect x="44" y="36" width="14" height="32" rx="2" fill="#f472b6" transform="rotate(-6 51 52)" />
          <rect x="64" y="48" width="14" height="34" rx="2" fill="#fde047" transform="rotate(4 71 65)" />
          <rect x="26" y="54" width="13" height="28" rx="2" fill="#38bdf8" transform="rotate(-10 32 68)" />
          {/* Bright stars */}
          <polygon points="104,20 109,34 123,34 111,42 116,56 104,47 92,56 97,42 85,34 99,34" fill="#fde047" />
          <circle cx="88" cy="76" r="4" fill="#fef08a" />
          <circle cx="116" cy="84" r="3" fill="#93c5fd" />
        </svg>
      );

    case 'summer':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Sun */}
          <circle cx="96" cy="36" r="22" fill="#fb923c" />
          <circle cx="96" cy="36" r="16" fill="#fde047" />
          {/* Palm trunk */}
          <path d="M36,106 Q32,74 44,44" stroke="#92400e" strokeWidth="8" fill="none" strokeLinecap="round" />
          <path d="M44,44 Q20,30 12,48" stroke="#16a34a" strokeWidth="7" fill="none" strokeLinecap="round" />
          <path d="M44,44 Q68,26 82,42" stroke="#22c55e" strokeWidth="7" fill="none" strokeLinecap="round" />
          <path d="M44,44 Q36,18 62,18" stroke="#16a34a" strokeWidth="6" fill="none" strokeLinecap="round" />
          {/* Ocean waves */}
          <path d="M4,88 Q24,76 44,88 T84,88 T124,88 L138,88 L138,116 L4,116 Z" fill="#0891b2" />
          <path d="M4,98 Q24,86 44,98 T84,98 T124,98 L138,98 L138,116 L4,116 Z" fill="#22d3ee" opacity="0.7" />
        </svg>
      );

    case 'matsuri':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Big firework burst */}
          <g transform="translate(86,44)">
            {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg, idx) => (
              <line
                key={deg}
                x1="0"
                y1="-8"
                x2="0"
                y2={idx % 2 === 0 ? '-32' : '-22'}
                stroke={idx % 3 === 0 ? '#fde047' : idx % 3 === 1 ? '#fb923c' : '#f43f5e'}
                strokeWidth="3"
                strokeLinecap="round"
                transform={`rotate(${deg})`}
              />
            ))}
            <circle cx="0" cy="0" r="5" fill="#fff" />
          </g>
          {/* Chochin lantern */}
          <rect x="26" y="42" width="24" height="6" rx="2" fill="#18181b" />
          <ellipse cx="38" cy="70" rx="18" ry="24" fill="#ef4444" stroke="#fde047" strokeWidth="2" />
          <line x1="22" y1="60" x2="54" y2="60" stroke="#991b1b" strokeWidth="1.5" />
          <line x1="20" y1="70" x2="56" y2="70" stroke="#991b1b" strokeWidth="1.5" />
          <line x1="22" y1="80" x2="54" y2="80" stroke="#991b1b" strokeWidth="1.5" />
          <text x="38" y="76" textAnchor="middle" fontSize="16" fontWeight="900" fill="#fef08a">祭</text>
          <rect x="26" y="92" width="24" height="6" rx="2" fill="#18181b" />
        </svg>
      );

    case 'autumn':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Maple leaf */}
          <g transform="translate(70,60)">
            <path d="M0,-44 L9,-20 L28,-28 L20,-8 L42,-4 L22,12 L30,26 L8,20 L0,40 L-8,20 L-30,26 L-22,12 L-42,-4 L-20,-8 L-28,-28 L-9,-20 Z" fill="#ea580c" stroke="#fbbf24" strokeWidth="2" />
            <line x1="0" y1="-26" x2="0" y2="48" stroke="#7c2d12" strokeWidth="3" strokeLinecap="round" />
          </g>
          {/* Small golden ginkgo */}
          <path d="M24,96 Q10,74 28,68 Q46,74 32,96 Z" fill="#facc15" />
          <path d="M112,38 Q100,20 116,16 Q132,20 120,38 Z" fill="#fb923c" />
        </svg>
      );

    case 'moon_viewing':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Big harvest moon */}
          <circle cx="80" cy="48" r="34" fill="#fef08a" />
          {/* Cute rabbit silhouette */}
          <ellipse cx="80" cy="54" rx="11" ry="8" fill="#ca8a04" opacity="0.55" />
          <circle cx="72" cy="46" r="6" fill="#ca8a04" opacity="0.55" />
          <ellipse cx="70" cy="34" rx="2.8" ry="8" fill="#ca8a04" opacity="0.55" transform="rotate(-12 70 34)" />
          <ellipse cx="76" cy="33" rx="2.8" ry="8" fill="#ca8a04" opacity="0.55" transform="rotate(8 76 33)" />
          {/* Susuki grass */}
          <path d="M20,112 Q28,74 16,44" stroke="#facc15" strokeWidth="3" fill="none" strokeLinecap="round" />
          <path d="M32,112 Q36,78 46,48" stroke="#fef08a" strokeWidth="3" fill="none" strokeLinecap="round" />
          {/* Tsukimi dango */}
          <rect x="62" y="96" width="52" height="12" rx="2" fill="#92400e" />
          <circle cx="74" cy="90" r="8" fill="#fffbeb" />
          <circle cx="88" cy="90" r="8" fill="#fffbeb" />
          <circle cx="102" cy="90" r="8" fill="#fffbeb" />
          <circle cx="81" cy="79" r="8" fill="#fffbeb" />
          <circle cx="95" cy="79" r="8" fill="#fffbeb" />
          <circle cx="88" cy="68" r="8" fill="#fffbeb" />
        </svg>
      );

    case 'winter':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Snowman */}
          <circle cx="70" cy="84" r="24" fill="#f1f5f9" />
          <circle cx="70" cy="48" r="17" fill="#f8fafc" />
          {/* Red bucket hat */}
          <rect x="56" y="18" width="28" height="18" rx="3" fill="#dc2626" />
          <rect x="52" y="32" width="36" height="5" rx="2" fill="#fde047" />
          {/* Scarf */}
          <rect x="54" y="60" width="32" height="8" rx="4" fill="#ef4444" />
          <rect x="74" y="64" width="8" height="18" rx="3" fill="#ef4444" />
          {/* Face */}
          <circle cx="64" cy="46" r="2.4" fill="#0f172a" />
          <circle cx="76" cy="46" r="2.4" fill="#0f172a" />
          <polygon points="70,48 80,52 70,54" fill="#f97316" />
          {/* Big snowflake */}
          <g transform="translate(28,36)" stroke="#bae6fd" strokeWidth="2.5" strokeLinecap="round">
            <line x1="0" y1="-14" x2="0" y2="14" />
            <line x1="-12" y1="-7" x2="12" y2="7" />
            <line x1="-12" y1="7" x2="12" y2="-7" />
          </g>
        </svg>
      );

    case 'strawberry':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          <path d="M70,104 C44,96 28,68 34,46 C38,32 54,30 70,32 C86,30 102,32 106,46 C112,68 96,96 70,104 Z" fill="#e11d48" />
          {/* Leaves */}
          <path d="M70,34 L46,24 L56,40 L38,40 L58,46 L70,38 L82,46 L102,40 L84,40 L94,24 Z" fill="#4ade80" />
          {/* Seeds */}
          {[
            [52, 56], [70, 54], [88, 56],
            [48, 72], [62, 70], [78, 70], [92, 72],
            [58, 86], [70, 88], [82, 86],
          ].map(([cx, cy], i) => (
            <ellipse key={i} cx={cx} cy={cy} rx="2.5" ry="4" fill="#fef08a" />
          ))}
        </svg>
      );

    case 'anniversary':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Crown */}
          <path d="M26,78 L34,34 L54,54 L70,22 L86,54 L106,34 L114,78 Z" fill="#eab308" stroke="#fef08a" strokeWidth="2.5" strokeLinejoin="round" />
          <rect x="26" y="78" width="88" height="16" rx="4" fill="#ca8a04" stroke="#fef08a" strokeWidth="2" />
          <circle cx="34" cy="30" r="5" fill="#fef08a" />
          <circle cx="70" cy="18" r="6" fill="#fef08a" />
          <circle cx="106" cy="30" r="5" fill="#fef08a" />
          {/* Gems */}
          <circle cx="52" cy="86" r="4" fill="#ef4444" />
          <circle cx="70" cy="86" r="4.5" fill="#38bdf8" />
          <circle cx="88" cy="86" r="4" fill="#ef4444" />
        </svg>
      );

    case 'space':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Ringed planet */}
          <ellipse cx="70" cy="64" rx="52" ry="14" fill="none" stroke="#38bdf8" strokeWidth="5" opacity="0.7" transform="rotate(-18 70 64)" />
          <circle cx="70" cy="64" r="28" fill="#7c3aed" stroke="#c4b5fd" strokeWidth="2" />
          <path d="M44,58 Q70,48 96,58" stroke="#38bdf8" strokeWidth="3" fill="none" opacity="0.7" />
          <path d="M22,74 Q70,90 118,52" fill="none" stroke="#7dd3fc" strokeWidth="5" strokeLinecap="round" />
          {/* Rocket */}
          <polygon points="108,16 118,32 98,32" fill="#f43f5e" />
          <rect x="102" y="32" width="12" height="16" rx="2" fill="#e2e8f0" />
          <circle cx="30" cy="28" r="3" fill="#fde047" />
          <circle cx="48" cy="22" r="2" fill="#fff" />
        </svg>
      );

    case 'cyber_neon':
    case 'retro_arcade':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Arcade joystick / controller */}
          <rect x="20" y="54" width="100" height="44" rx="18" fill="#1e1b4b" stroke={themeId === 'cyber_neon' ? '#22d3ee' : '#ec4899'} strokeWidth="3.5" />
          {/* D-pad */}
          <rect x="44" y="64" width="8" height="24" rx="2" fill="#e2e8f0" />
          <rect x="36" y="72" width="24" height="8" rx="2" fill="#e2e8f0" />
          {/* Glowing buttons */}
          <circle cx="92" cy="70" r="6" fill={themeId === 'cyber_neon' ? '#e879f9' : '#22d3ee'} />
          <circle cx="104" cy="82" r="6" fill="#fde047" />
          <circle cx="80" cy="82" r="6" fill="#22d3ee" />
          {/* Lightning bolt */}
          <polygon points="74,10 60,34 72,34 66,50 84,26 72,26" fill="#fde047" />
        </svg>
      );

    case 'sunset':
      return (
        <svg viewBox="0 0 140 120" className={className} aria-hidden="true">
          {/* Setting sun */}
          <circle cx="70" cy="68" r="30" fill="#fbbf24" />
          <circle cx="70" cy="68" r="24" fill="#fb7185" />
          {/* Horizon */}
          <rect x="0" y="72" width="140" height="40" fill="#881337" />
          <rect x="44" y="78" width="52" height="4" rx="2" fill="#fbbf24" opacity="0.8" />
          <rect x="52" y="88" width="36" height="4" rx="2" fill="#fdba74" opacity="0.7" />
          <rect x="60" y="98" width="20" height="3" rx="1.5" fill="#fde68a" opacity="0.6" />
        </svg>
      );

    default:
      return null;
  }
}

export function SeasonalBackdrop({ themeId }: { themeId?: string | null }) {
  const theme = getSiteTheme(themeId);
  const particles = useMemo(() => {
    if (theme.particleKind === 'none') return [];
    const count = theme.particleKind === 'rain' ? 24 : theme.particleKind === 'star' ? 22 : 18;
    const seedOffset = theme.id.length * 7;
    return buildParticles(count, seedOffset);
  }, [theme.id, theme.particleKind]);

  if (theme.id === 'default' || theme.particleKind === 'none') {
    return null;
  }

  return (
    <div
      aria-hidden="true"
      className="seasonal-backdrop fixed inset-0 z-0 pointer-events-none overflow-hidden"
    >
      {/* Strong ambient seasonal glows */}
      <div
        className="absolute -top-20 -left-20 w-80 h-80 rounded-full blur-3xl opacity-75"
        style={{ background: theme.glow1 }}
      />
      <div
        className="absolute top-1/3 -right-24 w-80 h-80 rounded-full blur-3xl opacity-70"
        style={{ background: theme.glow2 }}
      />
      <div
        className="absolute -bottom-24 left-1/4 w-72 h-72 rounded-full blur-3xl opacity-45"
        style={{ background: theme.glow1 }}
      />

      {/* Subtle watermark corner illustration so the season is unmistakable on every screen */}
      <div className="fixed bottom-16 right-1 opacity-15 select-none">
        <SeasonalIllustration themeId={theme.id} className="w-36 h-32" />
      </div>

      {particles.map((p) => {
        const color =
          theme.particleColors[p.colorIndex % Math.max(1, theme.particleColors.length)] ||
          theme.brandSoft;

        if (theme.particleKind === 'star' || theme.particleKind === 'sparkle') {
          return (
            <span
              key={p.id}
              className="seasonal-twinkle absolute rounded-full"
              style={{
                left: `${p.leftPct}%`,
                top: `${p.topPct}%`,
                width: `${theme.particleKind === 'star' ? p.size * 0.95 : p.size * 1.15}px`,
                height: `${theme.particleKind === 'star' ? p.size * 0.95 : p.size * 1.15}px`,
                backgroundColor: color,
                opacity: p.opacity,
                boxShadow: `0 0 ${Math.round(p.size * 2)}px ${color}`,
                animationDelay: `${p.delaySec}s`,
                animationDuration: `${3.0 + (p.id % 4) * 0.9}s`,
              }}
            />
          );
        }

        if (theme.particleKind === 'bubble' || theme.particleKind === 'ember') {
          return (
            <span
              key={p.id}
              className="seasonal-rise absolute rounded-full"
              style={{
                left: `${p.leftPct}%`,
                bottom: '-18px',
                width: `${theme.particleKind === 'bubble' ? p.size * 1.55 : p.size * 0.9}px`,
                height: `${theme.particleKind === 'bubble' ? p.size * 1.55 : p.size * 0.9}px`,
                backgroundColor: theme.particleKind === 'ember' ? color : 'transparent',
                border: theme.particleKind === 'bubble' ? `1.5px solid ${color}` : undefined,
                boxShadow: theme.particleKind === 'ember' ? `0 0 8px ${color}` : undefined,
                opacity: p.opacity,
                animationDelay: `${p.delaySec}s`,
                animationDuration: `${p.durationSec}s`,
                ['--drift' as string]: `${p.driftPx}px`,
              }}
            />
          );
        }

        if (theme.particleKind === 'rain') {
          return (
            <span
              key={p.id}
              className="seasonal-rain absolute rounded-full"
              style={{
                left: `${p.leftPct}%`,
                top: '-30px',
                width: '1.8px',
                height: `${16 + p.size * 1.9}px`,
                background: `linear-gradient(to bottom, transparent, ${color})`,
                opacity: p.opacity * 0.85,
                animationDelay: `${p.delaySec * 0.35}s`,
                animationDuration: `${1.7 + (p.id % 4) * 0.35}s`,
              }}
            />
          );
        }

        if (theme.particleKind === 'heart') {
          return (
            <svg
              key={p.id}
              viewBox="0 0 24 24"
              fill={color}
              className="seasonal-fall absolute"
              style={{
                left: `${p.leftPct}%`,
                top: '-22px',
                width: `${p.size * 1.65}px`,
                height: `${p.size * 1.65}px`,
                opacity: p.opacity * 0.82,
                animationDelay: `${p.delaySec}s`,
                animationDuration: `${p.durationSec + 2}s`,
                ['--drift' as string]: `${p.driftPx}px`,
              }}
            >
              <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" />
            </svg>
          );
        }

        const borderRadius =
          theme.particleKind === 'petal'
            ? '60% 0 60% 0'
            : theme.particleKind === 'leaf'
              ? '0 70% 0 70%'
              : theme.particleKind === 'confetti' || theme.particleKind === 'diamond'
                ? '1.5px'
                : '9999px';

        return (
          <span
            key={p.id}
            className="seasonal-fall absolute"
            style={{
              left: `${p.leftPct}%`,
              top: '-20px',
              width: `${theme.particleKind === 'confetti' ? p.size * 1.3 : p.size}px`,
              height: `${
                theme.particleKind === 'confetti'
                  ? p.size * 0.58
                  : theme.particleKind === 'petal'
                    ? p.size * 1.4
                    : p.size
              }px`,
              backgroundColor: color,
              borderRadius,
              opacity: p.opacity,
              boxShadow: theme.particleKind === 'snow' ? `0 0 6px ${color}` : undefined,
              animationDelay: `${p.delaySec}s`,
              animationDuration: `${p.durationSec}s`,
              ['--drift' as string]: `${p.driftPx}px`,
            }}
          />
        );
      })}
    </div>
  );
}

export function SeasonalBanner({
  themeId,
  customTitle,
  customSubtitle,
}: {
  themeId?: string | null;
  customTitle?: string | null;
  customSubtitle?: string | null;
}) {
  const theme = getSiteTheme(themeId);
  const title = (customTitle || '').trim() || theme.bannerTitle;
  const subtitle = (customSubtitle || '').trim() || theme.bannerSubtitle;

  if (theme.id === 'default' && !title && !subtitle) {
    return null;
  }

  return (
    <div
      className="relative overflow-hidden rounded-3xl border px-4 py-4 sm:px-6 sm:py-5 flex items-center justify-between gap-4 shadow-xl"
      style={{
        background: `linear-gradient(125deg, ${theme.brandDeep} 0%, ${theme.surface} 58%, ${theme.header} 100%)`,
        borderColor: theme.borderTint,
      }}
    >
      {/* Decorative highlight */}
      <div
        className="pointer-events-none absolute -top-10 -left-10 w-36 h-36 rounded-full blur-2xl opacity-55"
        style={{ background: theme.glow1 }}
      />
      <div
        className="pointer-events-none absolute -bottom-10 right-10 w-32 h-32 rounded-full blur-2xl opacity-50"
        style={{ background: theme.glow2 }}
      />

      <div className="relative min-w-0 flex-1 space-y-1.5">
        <div className="flex items-center gap-2 flex-wrap">
          <span
            className="text-[10px] font-extrabold tracking-widest uppercase px-2 py-0.5 rounded-md bg-black/30 border"
            style={{ color: theme.accentSecondary, borderColor: theme.borderTint }}
          >
            {theme.seasonLabel}
          </span>
        </div>
        {title && (
          <p className="font-display text-lg sm:text-xl font-black text-white leading-tight drop-shadow">
            {title}
          </p>
        )}
        {subtitle && (
          <p className="text-xs sm:text-sm text-zinc-100/90 leading-relaxed max-w-xl">
            {subtitle}
          </p>
        )}
      </div>

      {theme.id !== 'default' && (
        <div className="relative shrink-0 w-24 h-20 sm:w-28 sm:h-24 flex items-center justify-center drop-shadow-lg">
          <SeasonalIllustration themeId={theme.id} className="w-full h-full" />
        </div>
      )}
    </div>
  );
}
