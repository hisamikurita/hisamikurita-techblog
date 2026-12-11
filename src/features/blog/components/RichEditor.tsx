"use client";

import { useCodeCopy } from "../hooks/useCodeCopy";
import { useTableScroll } from "../hooks/useTableScroll";

type Props = {
  body?: string;
};

export const RichEditor = ({ body }: Props) => {
  useCodeCopy(body);
  useTableScroll(body);

  return <div className="editor" dangerouslySetInnerHTML={{ __html: body || "" }}></div>;
};
