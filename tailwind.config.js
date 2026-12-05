/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        primary: "#D46666",
      },
      fontFamily: {
        notosansjp: ["var(--font-noto-sans-jp)"],
        roboto: ["var(--font-roboto-condensed)"],
      },
      keyframes: {
        // アバターの丸の背景。グラデーションの板を左右へ回しながら少し膨らませ、明るいところを丸の縁に沿って行き来させる
        "avatar-bg": {
          "0%, 100%": { transform: "rotate(0deg) scale(1)" },
          "50%": { transform: "rotate(-70deg) scale(1.15)" },
        },
      },
      animation: {
        "avatar-bg": "avatar-bg 10s ease-in-out infinite",
      },
      transitionTimingFunction: {
        transform: "cubic-bezier(0.43, 0.05, 0.17, 1)",
        material: "cubic-bezier(0.26, 0.16, 0.1, 1)",
      },
    },
  },
  plugins: [],
};
