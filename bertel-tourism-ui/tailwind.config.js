import tailwindcssAnimate from 'tailwindcss-animate';

// Mix the resolved color with transparency so themed and translucent base tokens
// both keep their existing appearance when used without an opacity modifier.
const tokenColor = (token) => 'color-mix(in srgb, var(' + token + ') calc(<alpha-value> * 100%), transparent)';

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      spacing: {
        sidebar: '64px',
        rail: '280px',
      },
      colors: {
        /* P2 fix: these pointed at undefined --bg-base/--bg-surface/--bg-elevated tokens,
           so `.bg-surface` resolved to transparent (inputs rendered see-through). */
        base: tokenColor('--bg'),
        surface: tokenColor('--surface'),
        elevated: tokenColor('--panel-strong'),
        bg: tokenColor('--bg'),
        bgTint: tokenColor('--bg-tint'),
        surface2: tokenColor('--surface-2'),
        line: tokenColor('--line'),
        lineSoft: tokenColor('--line-soft'),
        lineStrong: tokenColor('--line-strong'),
        ink: {
          DEFAULT: tokenColor('--ink'),
          2: tokenColor('--ink-2'),
          3: tokenColor('--ink-3'),
          4: tokenColor('--ink-4'),
          foreground: tokenColor('--ink-foreground'),
        },
        teal: {
          DEFAULT: tokenColor('--teal'),
          2: '#0d4f4e',
          soft: tokenColor('--teal-soft'),
          tint: tokenColor('--teal-tint'),
        },
        orange: {
          DEFAULT: tokenColor('--accent-brand'),
          2: tokenColor('--accent-brand-strong'),
          soft: tokenColor('--orange-soft'),
          foreground: tokenColor('--accent-brand-foreground'),
        },
        brand: {
          green: tokenColor('--brand-green'),
          greenSoft: tokenColor('--brand-green-soft'),
          red: tokenColor('--brand-red'),
          warn: tokenColor('--brand-warn'),
        },
        accent: {
          cyan: tokenColor('--accent-cyan'),
          violet: tokenColor('--accent-violet'),
          emerald: tokenColor('--accent-emerald'),
        },
        /* Semantic families (RGPD refonte §p2) — bg/border/ink/accent per tone. */
        info: {
          bg: tokenColor('--info-bg'),
          border: tokenColor('--info-border'),
          ink: tokenColor('--info-ink'),
          accent: tokenColor('--info-accent'),
        },
        danger: {
          bg: tokenColor('--danger-bg'),
          border: tokenColor('--danger-border'),
          ink: tokenColor('--danger-ink'),
          strong: tokenColor('--danger-strong'),
        },
        warn: {
          bg: tokenColor('--warn-bg'),
          border: tokenColor('--warn-border'),
          ink: tokenColor('--warn-ink'),
          strong: tokenColor('--warn-strong'),
        },
        border: tokenColor('--border'),
        input: tokenColor('--input'),
        ring: tokenColor('--ring'),
        background: tokenColor('--background'),
        foreground: tokenColor('--foreground'),
        primary: {
          DEFAULT: tokenColor('--primary'),
          foreground: tokenColor('--primary-foreground'),
          ink: tokenColor('--primary-ink'),
        },
        secondary: {
          DEFAULT: tokenColor('--secondary'),
          foreground: tokenColor('--secondary-foreground'),
        },
        destructive: {
          DEFAULT: tokenColor('--destructive'),
          foreground: tokenColor('--destructive-foreground'),
        },
        muted: {
          DEFAULT: tokenColor('--muted'),
          foreground: tokenColor('--muted-foreground'),
        },
        card: {
          DEFAULT: tokenColor('--card'),
          foreground: tokenColor('--card-foreground'),
        },
        popover: {
          DEFAULT: tokenColor('--popover'),
          foreground: tokenColor('--popover-foreground'),
        },
      },
      borderRadius: {
        /* shadcn: lg still tracks --radius (14px via theme.ts) */
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
        /* Design scale (explicit px for Explorer / shell utilities) — crisp */
        shell: '6px',
        shellMd: '8px',
        shellLg: '10px',
        shellXl: '12px',
      },
      borderColor: {
        subtle: tokenColor('--border-subtle'),
      },
      boxShadow: {
        s: 'var(--shadow-s)',
        m: 'var(--shadow-m)',
        l: 'var(--shadow-l)',
      },
      fontFamily: {
        // audit S5 : pointe vers les variables next/font (cf. src/app/layout.tsx)
        // au lieu des littéraux Google Fonts.
        sans: ['var(--font-sans)', 'system-ui', 'sans-serif'],
        display: ['var(--font-display)', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
    },
  },
  plugins: [tailwindcssAnimate],
};
