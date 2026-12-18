import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        // Stardew Valley inspired palette
        sdv: {
          grass: "#6eb535",
          darkgrass: "#4a8f1f",
          lightgrass: "#9dce5c",
          gold: "#e4b83e",
          darkgold: "#c9942b",
          wood: "#8b6f47",
          darkwood: "#5d4b34",
          lightwood: "#b8956a",
          sky: "#8fc5da",
          darksky: "#4a90b5",
          soil: "#7d5e3a",
          orange: "#f59e42",
          red: "#d84e42",
          purple: "#a83a6a",
          pink: "#f89bc4"
        },
        steel: {
          50: "#f2f7f9",
          100: "#deedf1",
          200: "#bddce3",
          300: "#93c5d2",
          400: "#5aa2b8",
          500: "#3f879f",
          600: "#376f85",
          700: "#315c6d",
          800: "#2e4f5d",
          900: "#2b4450"
        },
        amberglass: "#efaa3b",
        mintline: "#9fe7cb"
      },
      fontFamily: {
        heading: ["Press Start 2P", "cursive"],
        body: ["Pixelify Sans", "sans-serif"],
        pixel: ["Press Start 2P", "cursive"]
      },
      boxShadow: {
        panel: "0 14px 40px rgba(12, 29, 43, 0.16)",
        pixel: "4px 4px 0 rgba(0, 0, 0, 0.3)"
      },
      fontSize: {
        xs: ["12px", "16px"],
        sm: ["14px", "20px"],
        base: ["16px", "22px"],
        lg: ["18px", "26px"],
        xl: ["20px", "28px"],
        "2xl": ["24px", "32px"],
        "3xl": ["28px", "36px"],
        "4xl": ["34px", "42px"],
        "5xl": ["42px", "50px"]
      }
    }
  },
  plugins: []
};

export default config;
