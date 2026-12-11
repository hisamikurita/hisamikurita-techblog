import { PageBlogDetail } from "@/features/blog/";
import { getBlogDetail } from "@/libs/microcms";
import { getContentId, getDraftKey } from "@/utils/parameters";
import { useEffect, useState } from "react";

const BlogDetail = () => {
  const [data, setData] = useState({});

  useEffect(() => {
    (async () => {
      // 下書き用のパラメーターがある場合は取得して、APIリクエストを行う
      const requestUrl = window.location.href;
      const draftKey = getDraftKey(requestUrl);
      const contentId = getContentId(requestUrl);
      const data = await getBlogDetail({ draftKey }, true, contentId);
      // 公開ページと同じ見た目にする。shiki が重いので、プレビューを開いたときだけ読み込む
      const { parseRichEditor } = await import("@/utils/parseRichEditor");
      data.body = await parseRichEditor({ body: data.body });
      setData(data);
    })();
  }, []);

  return <PageBlogDetail {...data} />;
};

export default BlogDetail;
