import { useEffect } from "react";

const MAX_LINES = 2;
const STEP = 40;
const LIMIT = 3000;

// セルの中身が何行になっているか（セル自体の高さは行で揃うので、中身の高さで測る）
const countLines = (cell: HTMLTableCellElement) => {
  const range = document.createRange();
  range.selectNodeContents(cell);
  const lineHeight = parseFloat(getComputedStyle(cell).lineHeight);
  return Math.round(range.getBoundingClientRect().height / lineHeight);
};

// どのセルも MAX_LINES 行に収まるまで表の最低幅を広げる。収まらない幅は table の overflow-x で横スクロールになる
const fitTable = (table: HTMLTableElement) => {
  const sections = table.querySelectorAll<HTMLElement>(":scope > thead, :scope > tbody");
  const cells = Array.from(table.querySelectorAll<HTMLTableCellElement>("th, td"));
  let width = 0;

  sections.forEach((s) => (s.style.minWidth = ""));
  while (width < LIMIT && cells.some((cell) => countLines(cell) > MAX_LINES)) {
    width = Math.max(width, sections[0]?.offsetWidth ?? 0) + STEP;
    sections.forEach((s) => (s.style.minWidth = `${width}px`));
  }
};

// 一度でも横スクロールしたらヒントを消す（同じ関数なので何度登録しても1つだけ）
const markScrolled = (e: Event) => ((e.currentTarget as HTMLElement).dataset.scrolled = "");

export const useTableScroll = (body?: string) => {
  useEffect(() => {
    // 画面に入った表に印を付ける。ヒントの表示時間はここから数える
    const observer = new IntersectionObserver(
      (entries) =>
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.toggleAttribute("data-in-view", true);
          observer.unobserve(entry.target);
        }),
      { rootMargin: "0px 0px -30% 0px" },
    );
    const fitAll = () =>
      document.querySelectorAll<HTMLTableElement>(".editor table").forEach((table) => {
        fitTable(table);
        table.toggleAttribute("data-scrollable", table.scrollWidth > table.clientWidth);
        table.addEventListener("scroll", markScrolled, { once: true, passive: true });
        observer.observe(table);
      });

    fitAll();
    document.fonts.ready.then(fitAll);
    window.addEventListener("resize", fitAll);
    return () => {
      window.removeEventListener("resize", fitAll);
      observer.disconnect();
    };
  }, [body]);
};
