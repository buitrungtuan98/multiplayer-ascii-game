import './globals.css'
import type { Metadata } from 'next';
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
