import './globals.css'
import type { Metadata } from 'next';
import { CrtOverlay } from '@ascii-game/ui-ascii';

export const metadata: Metadata = {
  title: 'ASCII Game Universe',
  description: 'Chơi game multiplayer ASCII miễn phí ngay trên trình duyệt — Uno, Zombie, Chicken Invaders, RTS. Chơi với bạn bè hoặc solo cùng bot.',
  openGraph: {
    title: 'ASCII Game Universe',
    description: 'Game multiplayer ASCII trên trình duyệt — chơi với bạn bè hoặc solo cùng bot.',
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
