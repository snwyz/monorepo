import type { MatchingEvidence, NoteContent } from "../src/index";

// 只保存路线事实，独立列出 26 项预期；不复制作者完整笔记、图片或签名。
const routeLines = [
  "D1｜乌鲁木齐 → S21沙漠高速 → 福海",
  "D2｜福海 → 阿勒泰 → 阿禾公路 → 铁热克提",
  "D3｜铁热克提 → 白哈巴",
  "D4｜白哈巴 ⇄ 喀纳斯（区间车往返）",
  "D5｜白哈巴 → 哈巴河 → 布尔津 → 克拉玛依",
  "D6｜克拉玛依 → 精河 → 温泉县",
  "D7｜温泉县 → 赛里木湖 → 果子沟 → 伊宁",
  "D8｜伊宁 → 特克斯八卦城 → 琼库什台",
  "D9｜琼库什台原地骑马、徒步、看日落",
  "D10｜琼库什台 → 巩留 → 新源 → 那拉提 → 巴音布鲁克",
  "D11｜巴音布鲁克 → 独库南段 → 库车大峡谷 → 轮台",
  "D12｜轮台 → 轮台胡杨林 → 库尔勒 → 乌鲁木齐",
];

export const note: NoteContent = {
  id: "6accc28f000000001b023b6e",
  title: "路线事实样本",
  text: routeLines.join("\n"),
  images: [],
};
export const expectedNames = [
  "乌鲁木齐",
  "福海",
  "阿勒泰",
  "铁热克提",
  "白哈巴",
  "喀纳斯",
  "白哈巴",
  "哈巴河",
  "布尔津",
  "克拉玛依",
  "精河",
  "温泉县",
  "赛里木湖",
  "果子沟",
  "伊宁",
  "特克斯八卦城",
  "琼库什台",
  "巩留",
  "新源",
  "那拉提",
  "巴音布鲁克",
  "库车大峡谷",
  "轮台",
  "轮台胡杨林",
  "库尔勒",
  "乌鲁木齐",
];
export const evidence: MatchingEvidence = {
  placeTasks: [
    {
      sourceName: "果子沟",
      candidates: [
        {
          id: "tuoli",
          name: "果子沟",
          kind: "other",
          district: "托里县",
          coordinate: [83.558859, 46.145554],
        },
        {
          id: "huocheng",
          name: "伊犁果子沟",
          kind: "scenic_area",
          district: "霍城县",
          coordinate: [81.166458, 44.46541],
        },
      ],
    },
  ],
  roadTasks: [
    {
      id: "duku",
      requirementName: "独库南段",
      fromName: "巴音布鲁克",
      toName: "库车大峡谷",
      requiredRefs: ["G217"],
      minimumCoverageRatio: 0.7,
      candidates: [
        {
          id: "detour",
          source: "routing",
          distanceMeters: 705600,
          sections: [{ ref: "G217", distanceMeters: 28000 }],
        },
        {
          id: "duku-reference",
          source: "reference",
          distanceMeters: 190358.9,
          sections: [{ ref: "G217", distanceMeters: 189734.4 }],
        },
      ],
    },
  ],
};
