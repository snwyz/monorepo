// 侧栏装饰在不同高度复用两组等高线，避免加载额外的地图资源。
function Contours({ count, transform }: { count: number; transform: string }) {
  return (
    <g transform={transform}>
      {Array.from({ length: count }, (_, i) => (
        <use
          key={i}
          href="#terrain-contour"
          transform={`scale(${1 + (2 * i) / count}) rotate(${i / 3})`}
          stroke={i % 5 === 0 ? "#93bbb3" : "#accbc6"}
        />
      ))}
    </g>
  );
}

export function SidebarTerrain() {
  return (
    <svg className="terrain" viewBox="0 0 227 412" fill="none" aria-hidden="true">
      <defs>
        <path
          id="terrain-contour"
          vectorEffect="non-scaling-stroke"
          strokeWidth=".85"
          d="M-44 0Q-44-32-13-47C20-62 49-45 43-21S55 2 36 22S30 52 10 48S-2 38-24 39S-42 18-44 0Z"
        />
        <linearGradient id="terrain-fade" x2="0" y2="1">
          <stop stopColor="white" stopOpacity="0" />
          <stop offset=".57" stopColor="white" stopOpacity=".65" />
          <stop offset=".82" stopColor="white" stopOpacity=".58" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </linearGradient>
        <mask id="terrain-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="227" height="412">
          <rect width="227" height="412" fill="url(#terrain-fade)" />
        </mask>
      </defs>
      <g mask="url(#terrain-mask)">
        <Contours count={21} transform="translate(0 122) skewX(-19)" />
        <Contours count={30} transform="translate(252 360) skewX(-28) scale(1.5)" />
      </g>
      <path
        d="M36 354C57 324 35 286 69 269S148 259 142 232 91 205 107 172 162 136 186 112"
        stroke="#268f7c" strokeWidth="2" strokeDasharray="3 6" strokeLinecap="round"
      />
      <circle cx="36" cy="354" r="10" fill="#d3e8e4" />
      <circle cx="36" cy="354" r="5.5" fill="white" stroke="#138c78" strokeWidth="2.4" />
      <circle cx="141" cy="229" r="4" fill="white" stroke="#138c78" strokeWidth="1.8" />
      <circle cx="186" cy="115" r="10" fill="#c2e2db" />
      <path d="M176 99a10 10 0 1 1 20 0c0 7-10 16-10 16s-10-9-10-16z" fill="#118672" stroke="white" strokeWidth="2" />
      <circle cx="186" cy="99" r="3.8" fill="white" />
    </svg>
  );
}
