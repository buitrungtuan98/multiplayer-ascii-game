import './globals.css'
import type { Metadata, Viewport } from 'next';
import { CrtOverlay } from '@ascii-game/ui-ascii';

export const metadata: Metadata = {
  title: 'ASCII Game Universe — Chơi',
  description: 'Sảnh chơi game multiplayer ASCII: tạo phòng, mời bạn bè, hoặc solo cùng bot.',
  openGraph: {
    title: 'ASCII Game Universe — Chơi',
    description: 'Tạo phòng, mời bạn bè, hoặc solo cùng bot.',
    type: 'website',
  },
}

// Realtime gameplay: lock zoom and cover the notch so the joystick/canvas layout
// is stable on phones (ROADMAP 4B-4).
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
  themeColor: '#000000',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body className="font-['Fira_Code']">
        <CrtOverlay />
        <div className="relative z-10">
          {children}
        </div>
      </body>
    </html>
  )
}
