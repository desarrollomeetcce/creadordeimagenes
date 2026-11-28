import type { Metadata, Viewport } from "next";
import "../components/video-editor/video-editor.css";
export const metadata: Metadata = {
  title: "Pulpo Studio",
  description: "Tu estudio de video para computadora y celular.",
  manifest: "/editor-app/manifest.webmanifest",
  icons: {
    icon: "/editor-app/icon-192.png?v=2",
    apple: "/editor-app/icon-180.png?v=2",
  },
  appleWebApp: {
    capable: true,
    title: "Pulpo Studio",
    statusBarStyle: "black-translucent",
  },
};
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#15141d",
};
export default function EditorLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
