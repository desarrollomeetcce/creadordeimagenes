import type { ReactNode } from "react";
const shapes = {
  tools: (
    <>
      <path d="M14 5a5 5 0 0 0-6 6L3 16a3 3 0 0 0 5 5l5-5a5 5 0 0 0 6-6l-4 3-4-4Z" />
      <path d="m18 2 1 2 2 1-2 1-1 2-1-2-2-1 2-1Z" />
    </>
  ),
  compress: (
    <>
      <path d="M8 3v5H3m5 0L2 2m14 1v5h5m-5 0 6-6M8 21v-5H3m5 0-6 6m14-1v-5h5m-5 0 6 6" />
    </>
  ),
  media: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <circle cx="8" cy="8" r="1.5" />
      <path d="m4 17 5-5 4 4 3-3 4 5" />
    </>
  ),
  sparkle: (
    <>
      <path d="m12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4Z" />
      <path d="m20 2 .6 1.4L22 4l-1.4.6L20 6l-.6-1.4L18 4l1.4-.6Z" />
    </>
  ),
  text: (
    <>
      <path d="M4 5h16M12 5v15M8 20h8M4 5v3m16-3v3" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 7h5m5 0h6M4 17h9m5 0h2" />
      <circle cx="11.5" cy="7" r="2.5" />
      <circle cx="15.5" cy="17" r="2.5" />
    </>
  ),
  screen: (
    <>
      <rect x="2" y="3" width="20" height="14" rx="3" />
      <path d="M8 21h8m-4-4v4M7 8V7h3m7 5v1h-3" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V3m-5 5 5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4" />
    </>
  ),
  download: (
    <>
      <path d="M12 3v13m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
    </>
  ),
  play: <path d="m9 5 11 7-11 7Z" fill="currentColor" stroke="none" />,
  pause: (
    <>
      <path d="M8 5v14M16 5v14" strokeWidth="4" />
    </>
  ),
  close: <path d="m6 6 12 12M6 18 18 6" />,
  scissors: (
    <>
      <circle cx="6" cy="6" r="3" />
      <circle cx="6" cy="18" r="3" />
      <path d="m8 8 13 13M8 16 21 3" />
    </>
  ),
  left: <path d="m14 5-7 7 7 7" />,
  right: <path d="m10 5 7 7-7 7" />,
  save: (
    <>
      <path d="M4 3h13l4 4v14H3V3Zm3 0v6h10V3M7 21v-8h10v8" />
    </>
  ),
  folder: <path d="M3 7V4h6l3 3h9v14H3Z" />,
  plus: <path d="M12 5v14M5 12h14" />,
  check: <path d="m5 12 4 4L19 6" />,
} satisfies Record<string, ReactNode>;
export function StudioIcon({
  name,
  size = 20,
}: {
  name: keyof typeof shapes;
  size?: number;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shapes[name]}
    </svg>
  );
}
