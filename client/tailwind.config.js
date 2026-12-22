/** @type {import('tailwindcss').Config} */
export default {
    darkMode: 'class',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: '#FFF7ED',
          100: '#FFEDD5',
          200: '#FED7AA',
          300: '#FDBA74',
          400: '#FB923C',
          500: '#F97316',
          600: '#EA580C',
          700: '#C2410C',
          800: '#9A3412',
          900: '#7C2D12',
          950: '#431407',
        },
        /* Design system tokens as Tailwind utilities */
        /* Foreground tokens (contrast P3, D-2620): text-fg-{hue} with
           -strong/-muted emphasis tiers; values live in index.css and
           resolve per theme and inside dark islands. */
        fg: {
          'red': 'var(--fg-red)', 'red-strong': 'var(--fg-red-strong)', 'red-muted': 'var(--fg-red-muted)',
          'orange': 'var(--fg-orange)', 'orange-strong': 'var(--fg-orange-strong)', 'orange-muted': 'var(--fg-orange-muted)',
          'amber': 'var(--fg-amber)', 'amber-strong': 'var(--fg-amber-strong)', 'amber-muted': 'var(--fg-amber-muted)',
          'yellow': 'var(--fg-yellow)', 'yellow-strong': 'var(--fg-yellow-strong)', 'yellow-muted': 'var(--fg-yellow-muted)',
          'lime': 'var(--fg-lime)', 'lime-strong': 'var(--fg-lime-strong)', 'lime-muted': 'var(--fg-lime-muted)',
          'green': 'var(--fg-green)', 'green-strong': 'var(--fg-green-strong)', 'green-muted': 'var(--fg-green-muted)',
          'emerald': 'var(--fg-emerald)', 'emerald-strong': 'var(--fg-emerald-strong)', 'emerald-muted': 'var(--fg-emerald-muted)',
          'teal': 'var(--fg-teal)', 'teal-strong': 'var(--fg-teal-strong)', 'teal-muted': 'var(--fg-teal-muted)',
          'cyan': 'var(--fg-cyan)', 'cyan-strong': 'var(--fg-cyan-strong)', 'cyan-muted': 'var(--fg-cyan-muted)',
          'sky': 'var(--fg-sky)', 'sky-strong': 'var(--fg-sky-strong)', 'sky-muted': 'var(--fg-sky-muted)',
          'blue': 'var(--fg-blue)', 'blue-strong': 'var(--fg-blue-strong)', 'blue-muted': 'var(--fg-blue-muted)',
          'indigo': 'var(--fg-indigo)', 'indigo-strong': 'var(--fg-indigo-strong)', 'indigo-muted': 'var(--fg-indigo-muted)',
          'violet': 'var(--fg-violet)', 'violet-strong': 'var(--fg-violet-strong)', 'violet-muted': 'var(--fg-violet-muted)',
          'purple': 'var(--fg-purple)', 'purple-strong': 'var(--fg-purple-strong)', 'purple-muted': 'var(--fg-purple-muted)',
          'fuchsia': 'var(--fg-fuchsia)', 'fuchsia-strong': 'var(--fg-fuchsia-strong)', 'fuchsia-muted': 'var(--fg-fuchsia-muted)',
          'pink': 'var(--fg-pink)', 'pink-strong': 'var(--fg-pink-strong)', 'pink-muted': 'var(--fg-pink-muted)',
          'rose': 'var(--fg-rose)', 'rose-strong': 'var(--fg-rose-strong)', 'rose-muted': 'var(--fg-rose-muted)',
          'brand': 'var(--fg-brand)', 'brand-strong': 'var(--fg-brand-strong)', 'brand-muted': 'var(--fg-brand-muted)',
          'slate': 'var(--fg-slate)', 'slate-strong': 'var(--fg-slate-strong)', 'slate-muted': 'var(--fg-slate-muted)',
          'gray': 'var(--fg-gray)', 'gray-strong': 'var(--fg-gray-strong)', 'gray-muted': 'var(--fg-gray-muted)',
          'zinc': 'var(--fg-zinc)', 'zinc-strong': 'var(--fg-zinc-strong)', 'zinc-muted': 'var(--fg-zinc-muted)',
          'neutral': 'var(--fg-neutral)', 'neutral-strong': 'var(--fg-neutral-strong)', 'neutral-muted': 'var(--fg-neutral-muted)',
          'stone': 'var(--fg-stone)', 'stone-strong': 'var(--fg-stone-strong)', 'stone-muted': 'var(--fg-stone-muted)',
        },
        surface: {
          DEFAULT: 'var(--color-surface)',
          2: 'var(--color-surface-2)',
          3: 'var(--color-surface-3)',
        },
        primary: {
          DEFAULT: 'var(--color-primary)',
          hover: 'var(--color-primary-hover)',
          bg: 'var(--color-primary-bg)',
        },
        content: 'var(--color-text)',
        muted: 'var(--color-text-muted)',
        'on-solid': '#ffffff',
        'on-action': 'var(--color-on-action)',
        action: {
          DEFAULT: 'var(--color-action)',
          hover: 'var(--color-action-hover)',
        },
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['Instrument Serif', 'Georgia', 'serif'],
      },
      borderColor: {
        DEFAULT: 'var(--color-border)',
        strong: 'var(--color-border-strong)',
      },
    },
  },
  plugins: [],
}
