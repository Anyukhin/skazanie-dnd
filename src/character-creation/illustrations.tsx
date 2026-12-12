import { useId } from 'react'

export function TheatreMask() {
  const ivory = useId()
  const silk = useId()
  return <svg viewBox="0 0 96 96">
    <defs>
      <linearGradient id={ivory} x2=".95" y2=".38">
        <stop stopColor="#985127" /><stop offset=".23" stopColor="#ffd688" />
        <stop offset=".47" stopColor="#fff5cf" /><stop offset=".73" stopColor="#f4be6c" /><stop offset="1" stopColor="#985228" />
      </linearGradient>
      <linearGradient id={silk} x2=".96" y2=".4">
        <stop stopColor="#5a1715" /><stop offset=".42" stopColor="#d54a34" />
        <stop offset=".66" stopColor="#942522" /><stop offset="1" stopColor="#310f13" />
      </linearGradient>
    </defs>
    <g fill={`url(#${silk})`} stroke="#300e0b" strokeWidth="1.5">
      <path d="M0 0h83C50 10 3 28 22 96H0Z" />
      <path d="M96 0H63l5 8Q88 34 71 96h25Z" />
      <path d="M23 27Q10 51 9 70t20 16Q12 78 22 66t7-37M70 21q19 0 16 24t9 23Q80 66 78 54Z" />
    </g>
    <g transform="rotate(-13 48 48)" strokeLinejoin="round">
      <path fill={`url(#${ivory})`} stroke="#371d10" strokeWidth="2"
        d="M15 16Q46 27 81 16L78 43Q76 63 55 79Q48 84 41 79Q21 65 18 42Z" />
      <path fill="#8b4721" d="M47 29l8 24-9 4 3-5Zm-26 8q9-14 23 0-13-7-23 0Zm54 0q-10-14-23 0 12-7 23 0Z" />
      <path fill="#2a1311" stroke="#efbc66" d="M22 39Q32 33 43 45Q28 51 22 39ZM74 39Q64 33 53 45Q68 51 74 39ZM31 55Q48 67 65 55Q48 83 31 55Z" />
      <path fill="none" stroke="#fff1ba" strokeWidth="1.8" d="M24 45q9 8 18 2m12 0q9 6 18-2M39 69q9 9 18 0M19 21q29 8 58 0" />
      <path fill="#cb4f30" stroke="#7f391b" d="M48 20l5 5-5 7-5-7Z"/>
      <path fill="#fff5ce" d="m47 23 2 2-3 1Z"/>
    </g>
  </svg>
}

export function Sailboat() {
  const sail = useId()
  return <svg viewBox="0 0 96 96">
    <defs>
      <linearGradient id={sail} x2="1" y2=".2">
        <stop stopColor="#ac6635" /><stop offset=".57" stopColor="#ffdc96" /><stop offset="1" stopColor="#fff4cc" />
      </linearGradient>
    </defs>
    <circle cx="55" cy="47" r="32" fill="#d58a45" opacity=".44" />
    <path d="M4 78q10-11 24-6t25 0q19-7 39 1L80 85H21Z" fill="#38636b" />
    <g stroke="#2d1913" strokeWidth="2" strokeLinejoin="round">
      <path d="M46 9v61" stroke="#e0a764" strokeWidth="3" />
      <path d="M47 8q14-5 24 6l-12-1 6 7-18-3Z" fill="#d8593e" />
      <path d="M43 17Q31 42 11 61L42 55Z M50 20q26 12 30 39-12-6-30-2 12-15 0-37Z" fill={`url(#${sail})`} />
      <path d="M12 63q34 4 73-3L72 75H26Z" fill="#9d4b28" />
    </g>
    <path d="M19 66q30 4 61-3M35 69h6m4 0h6m4-1h6" stroke="#ffdc99" strokeWidth="2" fill="none" />
    <path d="M9 78q9-3 19 0t21 0t23 0t16-2M30 84q7 2 17 0t24-1" stroke="#89c7c4" fill="none" strokeWidth="2.5" />
  </svg>
}

// Условные знаки на печатях, не транскрипция игровых языков.
const glyphs: Record<string, string> = {
  common: 'M15 27Q23 24 32 30Q41 24 49 27V43Q40 40 32 46Q24 40 15 43ZM32 30V46',
  dwarvish: 'M18 45V19L32 29 46 19V45L32 35ZM32 15V49M25 42L32 49 39 42',
  elvish: 'M33 49Q13 30 44 14Q46 42 27 41M20 48Q37 39 39 23M21 19L25 22',
  giant: 'M14 43L25 19 37 43ZM31 31L39 16 50 43H37M22 43L25 35 29 43',
  gnomish: 'M31 49V39Q15 37 20 24Q25 12 37 18Q46 26 36 31Q28 33 29 25M31 39Q44 41 47 31M26 48H37',
  goblin: 'M16 20L47 36 24 47 40 18 16 35M32 43V49',
  halfling: 'M15 32L32 17 49 32M21 28V44H43V28M26 44V37A6 6 0 0 1 38 37V44',
  orc: 'M19 17L22 38 34 47M45 17L42 38 30 47M16 31L48 25M32 20V37',
  abyssal: 'M24 15L33 27 43 15 40 34 32 48 24 34ZM15 25L29 37M49 25L35 37',
  celestial: 'M32 12L37 27 51 32 37 37 32 52 27 37 13 32 27 27ZM20 20L23 23M44 20L41 23',
  draconic: 'M22 45L33 33 18 25 40 15 34 23 47 31 36 34 43 45ZM27 25H30',
  'deep-speech': 'M13 31Q32 11 51 31Q32 51 13 31ZM32 22Q24 31 32 40Q40 31 32 22M23 42L20 46M41 42L44 46',
  infernal: 'M19 16Q19 27 32 31Q45 27 45 16M32 16V49M21 36H43M27 21L32 16 37 21',
  primordial: 'M32 14L47 40H17ZM32 49L47 24H17Z',
  sylvan: 'M32 48V23M20 17Q17 32 32 35Q47 32 44 17M15 23L21 26 26 19M49 23L43 26 38 19M26 40L32 46 38 40',
  undercommon: 'M16 19L26 30 31 19 35 36 43 18 48 21M20 46L26 36 32 45 39 40 44 47',
}

export function LanguageSeal({ id }: { id: string }) {
  const glyph = Object.hasOwn(glyphs, id) ? glyphs[id] : glyphs.common
  return <svg viewBox="0 0 64 64" fill="none" strokeLinejoin="round" strokeLinecap="round">
    <circle cx="32" cy="32" r="28" fill="#682720" stroke="#b17443" strokeWidth="2" />
    <circle cx="32" cy="32" r="24" fill="#451d18" stroke="#af6041" />
    <path d={glyph} stroke="#2e1612" strokeWidth="4" transform="translate(0 1.6)" />
    <path d={glyph} stroke="#ffd28a" strokeWidth="2.6" />
    <path d="M9 19Q20 1 39 6M44 55Q53 51 57 42" stroke="#ffd28a" />
  </svg>
}
