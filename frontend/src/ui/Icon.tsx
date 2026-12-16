const PATHS = {
  map: 'M2.5 5.5 7 3.5l6 2 4.5-2v11l-4.5 2-6-2-4.5 2zM7 3.5v11M13 5.5v11',
  inbox: 'M3 11.5 5 4.5h10l2 7v4H3zM3 11.5h4l1 2h4l1-2h4',
  branch: 'M6 6.3v7.4M14 9.8c0 3-8 1.5-8 4M7.8 4.5a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0zM7.8 15.5a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0zM15.8 8a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0z',
  layers: 'm10 3 7 3.5-7 3.5-7-3.5zM3 10l7 3.5 7-3.5M3 13.5 10 17l7-3.5',
  lock: 'M6.5 9h7a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2zM7 9V6.5a3 3 0 0 1 6 0V9',
  spark: 'M10 2.5c.6 3.8 1.7 4.9 5.5 5.5-3.8.6-4.9 1.7-5.5 5.5-.6-3.8-1.7-4.9-5.5-5.5 3.8-.6 4.9-1.7 5.5-5.5z',
  warn: 'M10 3.5 17.5 16h-15zM10 8.5v3.5M10 14.2v.1',
  check: 'm4.5 10.5 3.5 3.5 7.5-8',
  play: 'M6.5 4.5v11l9-5.5z',
  send: 'M3 10 17 3.5 13 17l-3.5-5.5zM9.5 11.5l7.5-8',
  eye: 'M3 10s2.5-5 7-5 7 5 7 5-2.5 5-7 5-7-5-7-5zM12.2 10a2.2 2.2 0 1 1-4.4 0 2.2 2.2 0 0 1 4.4 0z',
  clock: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM10 6v4.2l2.6 1.6',
  code: 'm7 6-4 4 4 4M13 6l4 4-4 4',
  right: 'm8 5 5 5-5 5',
  file: 'M5 2.5h7l3 3v12H5zM12 2.5v3h3',
  folder: 'M2.5 5h5l1.6 2h8.4v8.5h-15z',
  scale: 'M10 3v14M6 17h8M4 6h12M4 6l-2 5h4zM16 6l-2 5h4z',
  quote: 'M4 5h12v8H9l-4 3v-3H4zM7 8h6M7 10.5h4',
  menu: 'M3.5 6h13M3.5 10h13M3.5 14h13',
  chat: 'M3.5 5h13v9H9l-4 3v-3H3.5z',
  search: 'M13.5 8.5a5 5 0 1 1-10 0 5 5 0 0 1 10 0zM12.2 12.2 17 17',
  down: 'm5 8 5 5 5-5',
  back: 'm12 5-5 5 5 5',
  book: 'M4 4h5a2 2 0 0 1 1 1.7A2 2 0 0 1 11 4h5v11h-5a1.5 1.5 0 0 0-1 .6 1.5 1.5 0 0 0-1-.6H4zM10 5.7v9.9',
  home: 'M3.5 9 10 3.5 16.5 9v7.5H12v-5H8v5H3.5z',
  close: 'M5 5l10 10M15 5 5 15',
  pen: 'M4 16l.8-3.4L13 4.4a1.6 1.6 0 0 1 2.3 0l.3.3a1.6 1.6 0 0 1 0 2.3l-8.2 8.2zM11.6 5.8l2.6 2.6',
  plus: 'M10 4.5v11M4.5 10h11',
  more: 'M5 10v.1M10 10v.1M15 10v.1',
  plug: 'M7 2.5V7M13 2.5V7M4.5 7h11v2.5a5.5 5.5 0 0 1-11 0zM10 15v3',
} as const
export type IconName = keyof typeof PATHS

export function Icon({ name, small, go }: { name: IconName; small?: boolean; /** 刚发出去，飞一下 */ go?: boolean }) {
  return (
    <svg className={`ic${small ? ' ic-s' : ''}${go ? ' go' : ''}`} viewBox="0 0 20 20" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}
