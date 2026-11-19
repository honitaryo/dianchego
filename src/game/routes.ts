export type ThemeId = 'park' | 'city' | 'coast'

export interface RoutePoint {
  x: number
  z: number
  station?: string
}

export interface RouteDef {
  id: ThemeId
  name: string
  badge: string
  summary: string
  stations: string[]
  train: string
  accent: string
  roof: string
  points: RoutePoint[]
}

export const ROUTES: RouteDef[] = [
  {
    id: 'park',
    name: '公园小环线',
    badge: '短线 · 轻松',
    summary: '三站。穿过花田和小鸭子池塘，第一次开刚刚好。',
    stations: ['花朵站', '鸭子池站', '彩虹花园站'],
    train: '#2ec98a',
    accent: '#ff5d8f',
    roof: '#fff6e4',
    points: [
      { x: 0, z: -36 },
      { x: 0, z: 0, station: '花朵站' },
      { x: 0, z: 36 },
      { x: 18, z: 78 },
      { x: 55, z: 112 },
      { x: 112, z: 124 },
      { x: 168, z: 124, station: '鸭子池站' },
      { x: 224, z: 124 },
      { x: 268, z: 158 },
      { x: 296, z: 214 },
      { x: 296, z: 270, station: '彩虹花园站' },
      { x: 296, z: 318 },
    ],
  },
  {
    id: 'city',
    name: '城市叮叮线',
    badge: '中线 · 好玩',
    summary: '四站。面包店、图书馆、广场，最后停在学校门口。',
    stations: ['面包店站', '图书馆站', '广场站', '学校站'],
    train: '#ffce3a',
    accent: '#ff5a3c',
    roof: '#fffdf6',
    points: [
      { x: 0, z: -36 },
      { x: 0, z: 0, station: '面包店站' },
      { x: 0, z: 36 },
      { x: 26, z: 92 },
      { x: 84, z: 132 },
      { x: 154, z: 142 },
      { x: 214, z: 142, station: '图书馆站' },
      { x: 274, z: 142 },
      { x: 332, z: 176 },
      { x: 368, z: 232 },
      { x: 368, z: 300, station: '广场站' },
      { x: 368, z: 360 },
      { x: 318, z: 412 },
      { x: 248, z: 446 },
      { x: 176, z: 446, station: '学校站' },
      { x: 108, z: 446 },
    ],
  },
  {
    id: 'coast',
    name: '海边风景线',
    badge: '长线 · 风景多',
    summary: '五站。灯塔、渔船和大海，一路开到日落码头。',
    stations: ['贝壳湾站', '灯塔站', '小渔港站', '松林站', '日落码头站'],
    train: '#3aa0ff',
    accent: '#ffe14a',
    roof: '#fffdf8',
    points: [
      { x: 0, z: -40 },
      { x: 0, z: 0, station: '贝壳湾站' },
      { x: 0, z: 42 },
      { x: 30, z: 98 },
      { x: 96, z: 142 },
      { x: 168, z: 156 },
      { x: 236, z: 156, station: '灯塔站' },
      { x: 304, z: 156 },
      { x: 352, z: 204 },
      { x: 372, z: 272 },
      { x: 372, z: 342, station: '小渔港站' },
      { x: 372, z: 404 },
      { x: 328, z: 458 },
      { x: 262, z: 492 },
      { x: 188, z: 492, station: '松林站' },
      { x: 116, z: 492 },
      { x: 58, z: 548 },
      { x: 36, z: 616 },
      { x: 36, z: 686, station: '日落码头站' },
      { x: 36, z: 742 },
    ],
  },
]

export function routeById(id: string): RouteDef {
  const found = ROUTES.find((route) => route.id === id)
  if (!found) throw new Error(`未知线路 ${id}`)
  return found
}
