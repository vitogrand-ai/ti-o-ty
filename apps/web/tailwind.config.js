/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Фирменный синий «Ти-О-Ту» (#000CBF) — шкала построена от него
        // (см. brand_assets/BRAND.md).
        brand: {
          50: "#eef1ff",
          100: "#e0e4ff",
          200: "#c7ceff",
          300: "#a4adff",
          400: "#7f88fb",
          500: "#3d47f0", // рабочий синий UI (кнопки, ссылки)
          600: "#1a23dd",
          700: "#000cbf", // фирменный цвет бренда
          800: "#060fa0",
          900: "#0c137d",
          950: "#070b4a",
        },
        // Тёплый акцент — янтарь (для выделений и предупреждений)
        accent: {
          300: "#ffd166",
          400: "#fdba2f",
          500: "#f5a524",
          600: "#e08a0b",
        },
        // Глубокий тёмный (сине-чернильный) для сайдбара
        ink: {
          800: "#14183a",
          900: "#0d1029",
          950: "#070818",
        },
        // Холодный светлый нейтральный фон (в тон синему бренду)
        sand: {
          50: "#f8f9fc",
          100: "#f1f3f8",
          200: "#e5e8f0",
          300: "#d2d7e3",
        },
      },
      fontFamily: {
        display: ['"Space Grotesk"', "system-ui", "sans-serif"],
        sans: ['"Inter"', "system-ui", "sans-serif"],
      },
      letterSpacing: {
        tightest: "-0.03em",
      },
      boxShadow: {
        // Многослойные тени с оттенком фирменного синего
        card: "0 1px 2px rgba(7,11,74,0.05), 0 4px 16px rgba(7,11,74,0.07)",
        float:
          "0 2px 4px rgba(7,11,74,0.07), 0 12px 32px rgba(7,11,74,0.12), 0 0 0 1px rgba(7,11,74,0.03)",
        brand: "0 6px 20px rgba(0,12,191,0.32)",
      },
      borderRadius: {
        xl: "0.9rem",
        "2xl": "1.25rem",
      },
      keyframes: {
        "fade-up": {
          "0%": { opacity: "0", transform: "translateY(8px)" },
          "100%": { opacity: "1", transform: "translateY(0)" },
        },
      },
      animation: {
        "fade-up": "fade-up 0.35s cubic-bezier(0.16, 1, 0.3, 1)",
      },
    },
  },
  plugins: [],
};
